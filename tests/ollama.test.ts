import { describe, expect, it } from "vitest";
import { cosine, OllamaClient, OllamaError, stripThinkTags } from "../src/core/ollama";

function streamOf(lines: object[]): ReadableStream<Uint8Array> {
	const enc = new TextEncoder();
	const text = lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
	return new ReadableStream({
		start(controller) {
			controller.enqueue(enc.encode(text.slice(0, 9)));
			controller.enqueue(enc.encode(text.slice(9)));
			controller.close();
		},
	});
}

const fakeFetch = (handler: (url: string, init?: RequestInit) => Response) => ((url: string | URL | Request, init?: RequestInit) => Promise.resolve(handler(String(url), init))) as typeof fetch;

describe("OllamaClient", () => {
	it("streams chat content and strips think tags; embeds and lists models", async () => {
		const client = new OllamaClient(
			() => "http://x/",
			fakeFetch((url, init) => {
				// Ollama answers POST to /api/tags and /api/version with 405, so those must be GET.
				if (url.endsWith("/api/tags") || url.endsWith("/api/version")) {
					if (init?.method !== "GET" || init.body !== undefined) return new Response("405 method not allowed", { status: 405 });
					return new Response(url.endsWith("/api/tags") ? JSON.stringify({ models: [{ name: "a", size: 1, capabilities: ["tools"] }] }) : JSON.stringify({ version: "0.40.15" }));
				}
				if (init?.method !== "POST") return new Response("405 method not allowed", { status: 405 });
				if (url.endsWith("/api/chat")) return new Response(streamOf([{ message: { content: "<think>hm</think>Hel" } }, { message: { content: "lo" }, done: true }]));
				if (url.endsWith("/api/embed")) return new Response(JSON.stringify({ embeddings: [[1, 2]] }));
				return new Response("{}", { status: 404 });
			}),
		);
		expect(await client.version()).toBe("0.40.15");
		const deltas: string[] = [];
		expect(await client.chat({ model: "m", messages: [{ role: "user", content: "hi" }], onDelta: (d) => deltas.push(d) })).toBe("Hello");
		expect(deltas.join("")).toBe("<think>hm</think>Hello");
		expect(await client.embed("e", ["x"])).toEqual([[1, 2]]);
		expect(await client.embed("e", [])).toEqual([]);
		expect(await client.listModels()).toEqual([{ name: "a", size: 1, capabilities: ["tools"] }]);
	});

	it("falls back to the injected POST when fetch fails and surfaces Ollama errors", async () => {
		const client = new OllamaClient(
			() => "http://x",
			fakeFetch(() => {
				throw new Error("CORS");
			}),
			async (url, body, method) => {
				if (url.endsWith("/api/chat")) return method === "POST" && body !== undefined ? { status: 200, text: JSON.stringify({ message: { content: "fallback" } }) } : { status: 405, text: "" };
				if (url.endsWith("/api/tags")) return method === "GET" && body === undefined ? { status: 200, text: JSON.stringify({ models: [] }) } : { status: 405, text: "" };
				return { status: 404, text: JSON.stringify({ error: "model 'm' not found" }) };
			},
		);
		expect(await client.chat({ model: "m", messages: [] })).toBe("fallback");
		expect(await client.listModels()).toEqual([]);
		await expect(client.embed("m", ["x"])).rejects.toThrow(OllamaError);
		await expect(client.embed("m", ["x"])).rejects.toThrow(/not found/);
	});

	it("says that Ollama cannot be reached, and where, when neither transport gets through", async () => {
		// What Obsidian gives when Ollama is not running: fetch fails, then requestUrl rejects.
		const client = new OllamaClient(
			() => "http://localhost:11434",
			fakeFetch(() => {
				throw new TypeError("Failed to fetch");
			}),
			async () => {
				throw new Error("net::ERR_CONNECTION_REFUSED");
			},
		);
		for (const call of [() => client.chat({ model: "m", messages: [] }), () => client.embed("e", ["x"]), () => client.version()]) {
			await expect(call()).rejects.toThrow(OllamaError);
			await expect(call()).rejects.toThrow(/Cannot reach Ollama at http:\/\/localhost:11434\. Is it running\? \(net::ERR_CONNECTION_REFUSED\)/);
		}
	});

	it("says that the server is not Ollama when the reply is not what Ollama sends", async () => {
		// The Ollama URL points at some other web server (a wrong port): it answers 200 with a page.
		const page = "<!doctype html><html><body>It works</body></html>";
		const client = new OllamaClient(
			() => "http://localhost:8080",
			fakeFetch(() => new Response(page)),
			async () => ({ status: 200, text: page }),
		);
		for (const call of [() => client.chat({ model: "m", messages: [] }), () => client.embed("e", ["x"]), () => client.listModels()]) {
			await expect(call()).rejects.toThrow(OllamaError);
			await expect(call()).rejects.toThrow(/http:\/\/localhost:8080 did not answer like Ollama/);
		}
		// The same when only the fallback transport gets through.
		const viaFallback = new OllamaClient(
			() => "http://localhost:8080",
			fakeFetch(() => {
				throw new TypeError("Failed to fetch");
			}),
			async () => ({ status: 200, text: page }),
		);
		await expect(viaFallback.chat({ model: "m", messages: [] })).rejects.toThrow(/did not answer like Ollama/);
	});

	it("reads a URL typed without http:// as http", async () => {
		const urls: string[] = [];
		const client = new OllamaClient(
			() => " localhost:11434/ ",
			fakeFetch((url) => {
				urls.push(url);
				return new Response(JSON.stringify({ version: "1" }));
			}),
		);
		await client.version();
		expect(urls).toEqual(["http://localhost:11434/api/version"]);
		expect(new OllamaClient(() => "https://box.lan:11434/", fetch).baseUrl).toBe("https://box.lan:11434");
	});

	it("cosine and think stripping", () => {
		expect(cosine([1, 0], [1, 0])).toBe(1);
		expect(cosine([1, 0], [0, 1])).toBe(0);
		expect(stripThinkTags("<think>a</think>  b")).toBe("b");
	});
});
