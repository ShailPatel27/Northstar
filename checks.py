"""Run with python -m unittest checks from the Northstar directory."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import database


class WorkspaceChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # The API initializes SQLite at import. Redirect it before importing the app.
        directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        root = Path(directory.name)
        cls.enterClassContext(patch.multiple(
            database, DATA_DIR=root, DATABASE_PATH=root / "test.sqlite3", UPLOAD_DIR=root / "uploads"
        ))
        cls.enterClassContext(patch.dict(os.environ, ADMIN_EMAIL="", ADMIN_PASSWORD="", GOOGLE_API_KEY=""))
        from backend import api

        cls.api = api
        cls.enterClassContext(patch.object(api, "UPLOAD_DIR", root / "uploads"))
        cls.enterClassContext(patch.object(api, "index_document", return_value=1))
        cls.client = cls.enterClassContext(TestClient(api.app))

    def setUp(self):
        database.initialize_database()
        with database.connect() as db:
            db.execute("DELETE FROM documents")
            db.execute("DELETE FROM groups")
            db.execute("DELETE FROM users")
        self.admin, admin_id = self.signup("Admin")
        self.employee, self.user_id = self.signup("Employee")
        with database.connect() as db:
            db.execute("UPDATE users SET role = 'admin' WHERE id = ?", (admin_id,))
        self.group = self.create_group("People, Culture")
        self.other_group = self.create_group("Engineering")
        self.membership = f"/groups/{self.group}/members"
        result = self.client.post(self.membership, headers=self.admin, json={"user_id": self.user_id})
        self.assertEqual(result.status_code, 201)

    def signup(self, name):
        result = self.client.post("/auth/signup", json={
            "full_name": name, "email": f"{name}@example.org", "password": "example-password"
        })
        self.assertEqual(result.status_code, 201)
        body = result.json()
        return {"Authorization": f"Bearer {body['access_token']}"}, body["user"]["id"]

    def create_group(self, name):
        result = self.client.post("/groups", headers=self.admin, json={"name": name})
        self.assertEqual(result.status_code, 201)
        return result.json()["id"]

    def upload(self):
        result = self.client.post(
            "/documents", headers=self.admin, files={"files": ("leave.txt", b"Annual leave")},
            data={"group_ids": [self.group, self.other_group]},
        )
        self.assertEqual(result.status_code, 201)
        return result.json()["documents"][0]["id"]

    def test_download_respects_current_membership(self):
        doc_id = self.upload()
        url = f"/documents/{doc_id}/download"
        docs = self.client.get("/documents", headers=self.employee).json()
        self.assertEqual(docs[0]["group_ids"], [self.group])
        self.assertEqual(docs[0]["shared_groups"], "People, Culture")
        self.assertEqual(self.client.get(url).status_code, 401)
        response = self.client.get(url, headers=self.employee)
        self.assertEqual(response.content, b"Annual leave")
        self.assertIn("attachment", response.headers["content-disposition"])
        self.assertIn("no-store", response.headers["cache-control"])
        self.client.delete(f"{self.membership}/{self.user_id}", headers=self.admin)
        self.assertEqual(self.client.get(url, headers=self.employee).status_code, 404)
        self.assertEqual(self.client.get(url, headers=self.admin).content, b"Annual leave")
        events = self.client.get("/admin/audit", headers=self.admin).json()
        self.assertEqual(sum(e["action"] == "document_downloaded" and e["target"] == doc_id for e in events), 2)

    def test_download_rejects_missing_or_outside_files(self):
        doc_id = self.upload()
        for path in (self.api.UPLOAD_DIR / "missing", database.DATABASE_PATH):
            with database.connect() as db:
                db.execute("UPDATE documents SET stored_path = ? WHERE id = ?", (str(path), doc_id))
            result = self.client.get(f"/documents/{doc_id}/download", headers=self.admin)
            self.assertEqual(result.status_code, 404)

    def test_failed_questions_do_not_leave_empty_chats(self):
        for error, status in [(ValueError(), 409), (RuntimeError(), 503), (Exception(), 502)]:
            with patch.object(self.api, "answer_question", side_effect=error):
                result = self.client.post("/chat", headers=self.employee, json={"question": "Hello?"})
                self.assertEqual(result.status_code, status)
            self.assertEqual(self.client.get("/conversations", headers=self.employee).json(), [])

    def test_access_revoked_while_model_is_answering(self):
        doc_id = self.upload()

        def revoke_and_answer(*args):
            with database.connect() as db:
                db.execute("DELETE FROM group_memberships WHERE user_id = ?", (self.user_id,))
            return "Private answer", [{"document_id": doc_id}]

        with patch.object(self.api, "answer_question", side_effect=revoke_and_answer):
            result = self.client.post("/chat", headers=self.employee, json={"question": "Leave?"})
        self.assertEqual(result.status_code, 409)
        self.assertNotIn("Private answer", result.text)
        self.assertEqual(self.client.get("/conversations", headers=self.employee).json(), [])

    def test_chat_history_is_private_and_hides_revoked_sources(self):
        source = {"document_id": self.upload(), "excerpt": "Annual leave"}
        with patch.object(self.api, "answer_question", return_value=("Answer", [source])):
            result = self.client.post("/chat", headers=self.employee, json={"question": "Leave?"})
            self.assertEqual(result.status_code, 200)
            thread = result.json()["conversation_id"]
            url = f"/conversations/{thread}"
            self.assertEqual(self.client.get(url, headers=self.admin).status_code, 404)
            self.assertEqual(self.client.delete(url, headers=self.admin).status_code, 404)
            result = self.client.post("/chat", headers=self.employee,
                                      json={"question": "More?", "conversation_id": thread})
            self.assertEqual(result.status_code, 200)
        messages = self.client.get(url, headers=self.employee).json()
        self.assertEqual(len(messages), 4)
        self.assertEqual(messages[-1]["sources"], [source])
        self.client.delete(f"{self.membership}/{self.user_id}", headers=self.admin)
        messages = self.client.get(url, headers=self.employee).json()
        self.assertEqual(messages[-1]["sources"], [])
        self.assertIn("hidden", messages[-1]["content"])
        self.assertEqual(self.client.delete(url, headers=self.employee).status_code, 200)
        self.assertEqual(self.client.get(url, headers=self.employee).status_code, 404)

    def test_document_tools_respect_group_access(self):
        doc_id = self.upload()
        url = f"/documents/{doc_id}"
        self.assertEqual(self.client.get(url + "/preview", headers=self.employee).json()["content"], "Annual leave")
        self.assertEqual(self.client.get("/search?q=annual", headers=self.employee).json()[0]["id"], doc_id)
        self.client.put(url + "/favorite", headers=self.employee)
        self.assertTrue(self.client.get("/documents", headers=self.employee).json()[0]["favorite"])
        self.assertFalse(self.client.get("/documents", headers=self.admin).json()[0]["favorite"])
        self.client.delete(f"{self.membership}/{self.user_id}", headers=self.admin)
        self.assertEqual(self.client.get(url + "/preview", headers=self.employee).status_code, 404)
        self.assertEqual(self.client.get("/search?q=annual", headers=self.employee).json(), [])
        self.assertEqual(self.client.put(url + "/favorite", headers=self.employee).status_code, 404)
        result = self.client.post("/chat", headers=self.employee, json={"question": "Leave?", "document_id": doc_id})
        self.assertEqual(result.status_code, 404)

    def test_scoped_chat_and_renaming(self):
        doc_id = self.upload()
        with patch.object(self.api, "answer_question", return_value=("Answer", [{"document_id": doc_id}])) as ask:
            result = self.client.post("/chat", headers=self.employee, json={"question": "Leave?", "document_id": doc_id})
            self.assertEqual(ask.call_args.args[-1], doc_id)
        url = "/conversations/" + result.json()["conversation_id"]
        self.assertEqual(self.client.patch(url, headers=self.admin, json={"title": "Test"}).status_code, 404)
        self.assertEqual(self.client.patch(url, headers=self.employee, json={"title": "   "}).status_code, 422)
        self.client.patch(url, headers=self.employee, json={"title": "Benefits"})
        self.assertEqual(self.client.get("/conversations", headers=self.employee).json()[0]["title"], "Benefits")
