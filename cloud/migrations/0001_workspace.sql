CREATE TABLE workspaces (
  id TEXT PRIMARY KEY, expires INTEGER
);
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE, full_name TEXT NOT NULL, department TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','employee')), password TEXT, created_at TEXT NOT NULL
);
CREATE INDEX user_workspace ON users(workspace);
CREATE TABLE sessions (
  digest TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE INDEX session_expiry ON sessions(expires);
CREATE TABLE groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE, description TEXT NOT NULL, UNIQUE(workspace,name)
);
CREATE TABLE memberships (
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE,
  PRIMARY KEY(user_id,group_id)
);
CREATE TABLE invites (
  digest TEXT PRIMARY KEY, group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE TABLE documents (
  id TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  uploaded_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, filename TEXT NOT NULL,
  size_bytes INTEGER NOT NULL, created_at TEXT NOT NULL, content TEXT NOT NULL,
  sample INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX document_workspace ON documents(workspace, created_at);
CREATE TABLE shared (
  doc_id TEXT REFERENCES documents(id) ON DELETE CASCADE, group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE,
  PRIMARY KEY(doc_id,group_id)
);
CREATE TABLE favorites (
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, doc_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
  PRIMARY KEY(user_id,doc_id)
);
CREATE TABLE threads (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL, updated_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX thread_user ON threads(user_id, updated_at);
CREATE TABLE turns (
  id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  question TEXT NOT NULL, answer TEXT NOT NULL, sources TEXT NOT NULL
);
CREATE INDEX turn_thread ON turns(thread,id);
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor TEXT NOT NULL, action TEXT NOT NULL, details TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX workspace_events ON events(workspace,id);
CREATE TABLE usage (day TEXT PRIMARY KEY, calls INTEGER NOT NULL);
CREATE TABLE passages (
  doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE, ordinal INTEGER NOT NULL,
  body TEXT NOT NULL, PRIMARY KEY(doc_id,ordinal)
);
