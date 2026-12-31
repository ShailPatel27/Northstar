-- users.workspace and users.role describe the original workspace only.
-- Joining another workspace never transfers the account or its previous permissions.
CREATE TABLE joined_workspaces (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  joined_at TEXT NOT NULL,
  PRIMARY KEY(user_id, workspace)
);
CREATE INDEX joined_workspace_people ON joined_workspaces(workspace, user_id);

CREATE VIEW workspace_people AS
  SELECT id AS user_id, workspace, role, created_at AS joined_at FROM users
  UNION ALL
  SELECT user_id, workspace, 'employee', joined_at FROM joined_workspaces;

-- Preserve the old threads table and resolve all pre-existing conversations
-- to the user's original workspace. Only additional workspaces need a mapping.
CREATE TABLE joined_threads (
  thread TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
  workspace TEXT NOT NULL REFERENCES workspaces(id)
);
CREATE VIEW workspace_threads AS
  SELECT t.*, coalesce(j.workspace,u.workspace) AS workspace
  FROM threads t JOIN users u ON t.user_id=u.id
  LEFT JOIN joined_threads j ON j.thread=t.id;

-- Give active, temporary demos the same generic name as new demos.
UPDATE users SET full_name='Demo User'
WHERE password IS NULL AND workspace IN (SELECT id FROM workspaces WHERE expires IS NOT NULL);
