# Northstar setup guide

[Back to the README](../README.md) · [Run the Worker locally](../README.md#run-locally) · [Service health](https://me.lenex.dev/northstar/api/health)

The [browser interface](../frontend/) works with two independent backends. Each installation keeps its own accounts, files and conversations. You can run either one on its own.

| | Cloudflare Worker | Python service |
| --- | --- | --- |
| Browser path | `/northstar/` | `/` |
| Access model | Multiple workspaces, group invites and a temporary demo | One installation with an administrator who assigns users to groups |
| Storage | D1 for records and extracted text, private R2 for uploads | SQLite, Chroma and local files under `data/` |
| Answers | Keyword retrieval and Workers AI when available | Vector search with Chroma, LangGraph and Gemini |

## Deploy to Cloudflare

The published app uses [Wrangler](../cloud/wrangler.jsonc). Pushing to GitHub does not deploy it.

> [!WARNING]
> The checked-in configuration points to Northstar’s live resources. For a separate installation, replace the production settings with your own before running remote migrations or deploying.

1. Install Node.js 24 and npm. From the repository root, run `cd cloud`, then `npm ci`. Sign in to your Cloudflare account with `npx wrangler login`.
2. Create a D1 database and a private R2 bucket in your account. Enable Workers AI for document conversion and answer generation.
3. Edit [wrangler.jsonc](../cloud/wrangler.jsonc). Set your Worker name, domain and zone, D1 database name and ID, R2 bucket name and rate limit namespace IDs. Keep the binding names used by the code. The `local` environment has separate settings.
4. Keep routes for both `/northstar` and `/northstar/*`. The first redirects to `/northstar/`. The browser and session cookie use that path.
5. From `cloud/`, check the build and confirm the migration target. The commands below use the configured `DB` binding.

```sh
npm run check
npx wrangler d1 migrations list DB --remote
npx wrangler d1 migrations apply DB --remote
npm run deploy
```

Check `/northstar/api/health` on your domain for `{"status":"ok"}`. Open the sample workspace and ask about a file to test retrieval. The scheduled handler clears expired demos, sessions and invites hourly.

### Hosted limits

| Resource | Current setting |
| --- | --- |
| File types | PDF, DOCX, XLSX, XLSM, CSV, TXT and Markdown. The local Worker supports CSV, TXT and Markdown. |
| Per file | 25 MB and 240,000 extracted characters. Batch uploads run one file at a time. You can retry unfinished files. |
| Per workspace | 60 documents and 100 MB total |
| AI generation | 60 attempts per UTC day shared across the deployment. Conversion and storage usage are separate. |
| Expiry | 24 hours for demos and single-use invites, 30 days for regular sessions |

### Accounts and data

- Direct signup creates a workspace with an administrator and a **Team** group. Signing up through an invitation joins that group as an employee. Existing members and administrators can open their own group’s link without consuming it.
- The uploader or a workspace administrator can delete a file. The activity log records administrative actions and downloads. Chat questions stay in private history and are excluded from audit events.
- Hosted sessions use an HttpOnly cookie. Cloudflare processes uploads and questions. The public prototype has no email verification, password reset, malware scanning or enterprise identity integration. Use non-sensitive data only.

## Run the Python backend

Use Python 3.11. From the root of the repository, create a virtual environment.

```sh
python -m venv .venv
```

Activate it and copy [.env.example](../.env.example) if you don’t already have a `.env` file.

**macOS or Linux**

```sh
source .venv/bin/activate
test -f .env || cp .env.example .env
```

**Windows PowerShell**

```powershell
.\.venv\Scripts\Activate.ps1
if (-not (Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }
```

Install dependencies and run the tests. They use temporary storage and simulated model responses.

```sh
python -m pip install -r requirements.txt
python -m unittest -v checks
```

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env` before starting the server. The password must contain at least eight characters. Startup creates or updates that administrator account. Set `GOOGLE_API_KEY` to enable indexing and answers. The Python service sends document text and chat data to Google.

```sh
python -m uvicorn backend.api:app --reload
```

Open [Northstar](http://127.0.0.1:8000/) or the [interactive API docs](http://127.0.0.1:8000/docs). Sign in as the administrator, create a group and assign members. Public signups create employee accounts that need a group assignment.

For the optional Streamlit client, activate the same environment in a second terminal and run `python -m streamlit run frontend/app.py` while FastAPI is running. The client reads `PLATFORM_API_URL` from `.env`.

Keep `.env`, credentials, uploads, databases and the vector index out of source control.
