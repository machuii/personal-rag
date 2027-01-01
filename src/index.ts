import { env } from "cloudflare:workers";

export default {
	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);

		// 1. RAG Answer Endpoint
		if (url.pathname === "/api/ask" && request.method === "POST") {
			try {
				const { question, maxResults = 6 } = await request.json<{
					question: string;
					maxResults?: number;
				}>();

				if (!question?.trim()) {
					return Response.json({ error: "Question is required" }, { status: 400 });
				}

				const response = await env.MY_SEARCH.chatCompletions({
					messages: [
						{
							role: "system",
							content:
								"You are a personal knowledge assistant. Answer using ONLY the retrieved documents and notes. " +
								"Cite the source file name(s) inline. If the retrieved context does not contain the answer, clearly state that.",
						},
						{ role: "user", content: question },
					],
					model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
					ai_search_options: {
						retrieval: {
							max_num_results: maxResults,
						},
						query_rewrite: {
							enabled: true,
						},
					},
				});

				return Response.json(response);
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				return Response.json({ error: message }, { status: 500 });
			}
		}

		// 2. Raw Retrieval Endpoint (great for debugging RAG chunk quality)
		if (url.pathname === "/api/search" && request.method === "POST") {
			try {
				const { question } = await request.json<{ question: string }>();
				const results = await env.MY_SEARCH.search({
					messages: [{ role: "user", content: question }],
				});
				return Response.json(results);
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				return Response.json({ error: message }, { status: 500 });
			}
		}

		// 3. Add New Note Endpoint (stores .md in R2 -> auto-indexed by AI Search)
		if (url.pathname === "/api/notes" && request.method === "POST") {
			try {
				const { title, tags, body } = await request.json<{
					title: string;
					tags?: string;
					body: string;
				}>();

				if (!title?.trim() || !body?.trim()) {
					return Response.json({ error: "Title and body are required" }, { status: 400 });
				}

				const slug = title
					.toLowerCase()
					.replace(/[^a-z0-9]+/g, "-")
					.replace(/(^-|-$)/g, "")
					.slice(0, 50);

				const datePrefix = new Date().toISOString().slice(0, 10);
				const key = `notes/${datePrefix}-${Date.now()}-${slug || "note"}.md`;

				const markdown = [
					`# ${title.trim()}`,
					`Date: ${new Date().toISOString()}`,
					tags?.trim() ? `Tags: ${tags.trim()}` : null,
					"",
					body.trim(),
					"",
				]
					.filter((line) => line !== null)
					.join("\n");

				await env.DOCS_BUCKET.put(key, markdown, {
					httpMetadata: { contentType: "text/markdown; charset=utf-8" },
				});

				return Response.json({ ok: true, key });
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				return Response.json({ error: message }, { status: 500 });
			}
		}

		// 4. Minimal Web UI (works on mobile & laptop)
		return new Response(HTML_UI, {
			headers: { "Content-Type": "text/html; charset=utf-8" },
		});
	},
} satisfies ExportedHandler;

const HTML_UI = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <title>Personal RAG</title>
  <style>
    :root { font-family: system-ui, -apple-system, sans-serif; color-scheme: light dark; }
    body { max-width: 720px; margin: 1.5rem auto; padding: 0 1rem; line-height: 1.5; }
    textarea, input, button {
      width: 100%; box-sizing: border-box; margin: 0.4rem 0;
      padding: 0.65rem; font-size: 1rem; border-radius: 6px; border: 1px solid #888;
    }
    button { cursor: pointer; font-weight: 600; }
    .row { display: flex; gap: 0.5rem; }
    .row button { flex: 1; }
    pre {
      white-space: pre-wrap; word-break: break-word;
      padding: 1rem; border-radius: 6px; border: 1px solid #8884;
      background: #8881; min-height: 2rem;
    }
    hr { margin: 2rem 0; border: 0; border-top: 1px solid #8884; }
  </style>
</head>
<body>
  <h2>Ask Personal RAG</h2>
  <textarea id="q" rows="3" placeholder="Ask about your PDFs, images, or notes..."></textarea>
  <div class="row">
    <button onclick="ask()">Ask (RAG Answer)</button>
    <button onclick="debugSearch()">Inspect Chunks</button>
  </div>
  <pre id="out">Answers will appear here...</pre>

  <hr />
  <h2>Add Note</h2>
  <input id="title" placeholder="Note title" />
  <input id="tags" placeholder="Tags (optional, e.g. tax, receipts, project-x)" />
  <textarea id="body" rows="5" placeholder="Write your note in Markdown..."></textarea>
  <button onclick="saveNote()">Save &amp; Index Note</button>
  <div id="status"></div>

  <script>
    const out = document.getElementById("out");
    async function ask() {
      const question = document.getElementById("q").value;
      if (!question.trim()) return;
      out.textContent = "Retrieving & generating answer...";
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question })
      });
      const data = await res.json();
      out.textContent = data?.choices?.[0]?.message?.content || JSON.stringify(data, null, 2);
    }

    async function debugSearch() {
      const question = document.getElementById("q").value;
      if (!question.trim()) return;
      out.textContent = "Fetching raw retrieved chunks...";
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question })
      });
      const data = await res.json();
      out.textContent = JSON.stringify(data, null, 2);
    }

    async function saveNote() {
      const status = document.getElementById("status");
      status.textContent = "Saving note to R2...";
      const res = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: document.getElementById("title").value,
          tags: document.getElementById("tags").value,
          body: document.getElementById("body").value
        })
      });
      const data = await res.json();
      if (data.ok) {
        status.textContent = "Saved to " + data.key + " (AI Search will index automatically).";
        document.getElementById("title").value = "";
        document.getElementById("tags").value = "";
        document.getElementById("body").value = "";
      } else {
        status.textContent = "Error: " + (data.error || "Failed to save");
      }
    }
  </script>
</body>
</html>`;
