# Northstar

[Open Northstar](https://me.lenex.dev/northstar) · [Check service health](https://me.lenex.dev/northstar/api/health)

Northstar is a document library and question-answering workspace for teams. Use **Explore a sample workspace** to try the hosted app without an account. Each demo has an independent copy of three synthetic documents, expires after 24 hours and is cleaned up hourly. Demo workspaces cannot upload files or invite members.

## First steps

1. Create an account to start your own workspace. Choose whether to include sample documents. Your first group is called Team.
2. In **Administration**, create another group or use **Invite** on a group. Share the single-use link privately. It expires in 24 hours. Recipients can sign in, join with their current account, or create an account. Opening a link does not redeem it. Existing group members and administrators can open their own group without using the invitation.
3. Upload a file in **Knowledge base** and select who can read it. Administrators see all documents in their workspace. Employees can share only with their own groups. The uploader or an administrator can delete a file.
4. Search filenames, groups, uploaders or extracted text. Click a filename for a text preview. Star files to keep them on the overview.
5. Select **Ask about this file** or choose a scope above the assistant input. Verify key details by opening the sources. Enter sends a message and Shift+Enter adds a line. Rename, search, export or delete a private conversation.

Already signed in? Open your invitation in that browser and select **Accept invitation**. If the link opens in a different browser, copy the link, then go to **Overview → Join group** in Northstar and paste it there. You can check the group and the account before you accept.

If you belong to several workspaces, use the workspace selector at the top of the page to switch between them. Each tab remembers its selection. Your role, groups, files, and chat history are specific to the selected workspace. Joining a different workspace grants employee access there and preserves your original role.

Use the search icon or **Ctrl+K** (**⌘K** on Mac) anywhere in the workspace to jump to a document, group or chat by name. Use the arrow keys and Enter to open a result.

Deleting a file or revoking group access hides previous answers that used the affected documents when history is reloaded. It cannot recall downloaded files or exports.

## Hosted deployment

The browser app is shared between two independent backends. The hosted version uses a Cloudflare Worker in `cloud/`, D1 for identity, permissions, extracted text and conversations, private R2 storage for originals, and Workers AI for Office/PDF conversion and answer generation. It ranks passages by question terms and sends up to four authorized excerpts to the model. It shows retrieved passages directly if generation fails or the deployment-wide cap of 60 generations per UTC day is reached. Conversion and storage usage are separate.

- Supported formats include PDF, DOCX, XLSX, XLSM, CSV, TXT and Markdown. Each hosted upload is limited to 25 MB and 240,000 extracted characters. Workspace limits are 60 files and 100 MB. Batches upload one file at a time and retain unfinished files for retry.
- Hosted sign-in uses a 30-day HttpOnly session cookie. A fresh signup creates an isolated workspace. Only an invitation joins an existing workspace. Admin actions and downloads appear in the activity log. Chat prompts are kept in private history and excluded from audit events.
- This is a public prototype. Email verification, password recovery, malware scanning and enterprise identity management are not configured. Keep sensitive documents out of the service. Cloudflare processes hosted uploads and questions. Never commit credentials or uploads.

### Run the Worker locally

Use Node.js 24 and npm. From this repository's root run

```sh
cd cloud
npm ci
npm run db:local
npm run dev
```

Open http://127.0.0.1:8796/northstar/ and run `npm test` in a second terminal from `cloud/`. The integration tests target only the local server. The local environment omits the remote AI binding intentionally. Use TXT, Markdown and CSV for local Worker uploads. The assistant displays retrieved text.

### Publish a change

The release uses Wrangler directly. Git pushes do not deploy. The production configuration in `cloud/wrangler.jsonc` targets this project's specific routes, D1 database and R2 bucket. For a separate installation, provision your own resources and update the configuration before running remote commands. Keep the public mount point at `/northstar/`.

```sh
cd cloud
npm ci
npm run check
npx wrangler d1 migrations apply lenex-northstar --remote
npm run deploy
```

The route without a trailing slash redirects to the canonical path. Only the browser bundle and artwork in `frontend/` are published as assets. The scheduled handler clears expired sessions, demos and invitations.

## Run the independent Python version

The original FastAPI service uses SQLite, Chroma, LangGraph and Gemini. It stores files under `data/` and runs at the root URL. It has its own accounts, uploads, API and access model. Hosted accounts and documents are never imported. In this version the administrator is configured through the environment. Public signup creates employees who need group assignment by the administrator.

Use Python 3.11 in a virtual environment. From this repository’s root install dependencies, copy `.env.example` to `.env`, then set the administrator credentials and Google API key.

```sh
python -m pip install -r requirements.txt
python -m unittest -v checks
python -m uvicorn backend.api:app --reload
```

Open http://127.0.0.1:8000/ or http://127.0.0.1:8000/docs. For the optional legacy Streamlit client run `python -m streamlit run frontend/app.py` in another terminal while FastAPI is running. The browser client provides the full set of document and chat tools.

Python tests use temporary storage and simulated model responses. The Python service sends indexed document text and chat data to Google. Keep `.env`, the database, vector index and original uploads private.
