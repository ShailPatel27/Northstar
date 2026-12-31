<p align="center">
  <img src="frontend/assets/northstar%20logo%202%20no%20bg.png" width="72" alt="">
</p>
<h1 align="center">Northstar</h1>
<p align="center">Search your team’s documents, ask a question, and read the passage behind the answer.</p>
<p align="center">
  <a href="https://me.lenex.dev/northstar/"><strong>Live demo</strong></a> ·
  <a href="#run-locally">Run locally</a> ·
  <a href="#how-answers-work">How it works</a> ·
  <a href="docs/setup.md">Setup</a>
</p>

[![Northstar overview with a question box, starred expense policy, recent documents and two saved conversations](docs/screenshots/overview.png)](https://me.lenex.dev/northstar/)

## Try it without an account

1. [Open Northstar](https://me.lenex.dev/northstar/) and choose **Explore a sample workspace**.
2. In **Knowledge base**, open **Expense policy.txt** and select **Ask about this file**.
3. Ask **“When should I submit an expense, and who approves it?”**
4. Under **Sources**, expand **Expense policy.txt** and compare the answer with the [sample policy](sample_docs/finance_expense_policy.txt). Look for the 30-day deadline and the approval threshold of 500 currency units.

<p align="center">
  <a href="docs/screenshots/mobile-library.png"><img src="docs/screenshots/mobile-library.png" width="32%" alt="Mobile knowledge base with the expense policy starred"></a>
  <a href="docs/screenshots/mobile-preview.png"><img src="docs/screenshots/mobile-preview.png" width="32%" alt="Expense policy preview with the Ask about this file button"></a>
  <a href="docs/screenshots/mobile-answer.png"><img src="docs/screenshots/mobile-answer.png" width="32%" alt="Answer about expense deadlines and approvals with the cited policy expanded"></a>
</p>

Each demo includes its own [three sample documents](sample_docs/) and expires after 24 hours. Create a permanent account to upload files or invite teammates.

> [!IMPORTANT]
> Use non-sensitive files and questions on the public prototype. Cloudflare processes hosted uploads and questions. Email verification, password recovery and malware scanning are not configured.

## Working with a team

| Task | Where to start |
| --- | --- |
| Find a document, chat or group | Press **Ctrl+K** or **⌘K** to search by name. Use **Knowledge base** to search inside files, filter by group or star a document. |
| Share a file | Choose **Upload documents** and select the groups that can read it. Workspace admins can see every file. Members can share with their own groups. |
| Invite a teammate | Open **Administration → Groups → Invite**. Send the single-use link privately. It expires in 24 hours. |
| Accept an invite | Open the link while signed in, or paste it into **Overview → Join group**. Confirm the account and group before accepting. New users can sign up from the link. |
| Switch workspaces | Use the selector at the top of the page. Each tab remembers its workspace. Your role, groups, documents and chats stay separate. |
| Keep a useful answer | Rename a private chat or export it as Markdown. You can also search past conversations and delete them. |

## Run locally

The quickest way to explore the code is the local Cloudflare Worker. Use **Node.js 24** and **npm**. Local development uses simulated storage and needs no AI key.

```sh
git clone https://github.com/ShailPatel27/Northstar.git
cd Northstar/cloud
npm ci
npm run db:local
npm run dev
```

Open [Northstar locally](http://127.0.0.1:8796/northstar/). Try the sample workspace or upload a TXT, Markdown or CSV file with a local account. The local assistant returns matching passages directly.

Keep the server running and run `npm test` in a second terminal from `cloud/`. The [integration tests](cloud/tests/workspace.test.js) cover invitations, workspace isolation, access revocation and private chats.

For other installations, see [Cloudflare deployment](docs/setup.md#deploy-to-cloudflare) or [FastAPI with Gemini](docs/setup.md#run-the-python-backend).

## How answers work

The hosted app uses retrieval-augmented generation. [The Worker](cloud/chat.js) checks workspace and group access before ranking passages by how many words they share with the question. You can narrow a search to one document.

It sends up to four passages to Workers AI and asks for numbered citations. Expand a source to read the excerpt or open the original document. If generation fails or the shared daily limit is reached, Northstar displays the retrieved text directly.

<details>
<summary>See the desktop assistant with an expanded source</summary>

![Northstar answering the expense question beside the conversation history, with the source passage expanded](docs/screenshots/assistant.png)

</details>

When you reload a chat, Northstar checks access again. If a source was deleted or you lost access to it, the previous answer is hidden. Copies you already downloaded or exported remain available.

### Inside the repository

| Directory | Purpose |
| --- | --- |
| [frontend/](frontend/) | Shared browser interface in HTML, CSS and JavaScript, plus the optional Streamlit client |
| [cloud/](cloud/) | Hosted Worker, D1 migrations, R2 file storage, Workers AI integration and tests |
| [backend/](backend/) | Independent Python service using FastAPI, SQLite, Chroma, LangGraph and Gemini |
| [sample_docs/](sample_docs/) | Synthetic engineering handbook, leave policy and expense policy used in the demo |

## License

Built by [Shail Patel](https://github.com/ShailPatel27) and released under the [MIT License](LICENSE).
