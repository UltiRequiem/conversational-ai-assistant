"use client";

import { FileText, Loader2, Send, Upload } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";

interface UploadedDocument {
	id: string;
	filename: string;
	chunkCount: number;
}

interface Citation {
	id: string;
	filename: string;
	page: number | null;
	score: number;
}

interface ChatMessage {
	role: "user" | "assistant";
	content: string;
	citations?: Citation[];
	truncated?: boolean;
}

function pluralize(count: number, word: string) {
	return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export default function Home() {
	const [documents, setDocuments] = useState<UploadedDocument[]>([]);
	const [messages, setMessages] = useState<ChatMessage[]>([]);
	const [input, setInput] = useState("");
	const [uploading, setUploading] = useState(false);
	const [sending, setSending] = useState(false);
	const fileInputRef = useRef<HTMLInputElement>(null);

	async function handleUpload(file: File) {
		setUploading(true);
		try {
			const formData = new FormData();
			formData.append("file", file);

			const response = await fetch("/api/ingest", {
				method: "POST",
				body: formData,
			});
			const data = await response.json();

			if (!response.ok) {
				toast.error(data.error ?? "Failed to upload document");
				return;
			}

			setDocuments((prev) => [
				...prev,
				{
					id: data.documentId,
					filename: data.filename,
					chunkCount: data.chunkCount,
				},
			]);
			toast.success(
				`${data.filename} indexed (${pluralize(data.chunkCount, "chunk")})`,
			);
		} catch {
			toast.error("Failed to upload document");
		} finally {
			setUploading(false);
			if (fileInputRef.current) fileInputRef.current.value = "";
		}
	}

	async function handleSend(event: FormEvent) {
		event.preventDefault();
		const message = input.trim();
		if (!message || sending) return;

		setInput("");
		setMessages((prev) => [...prev, { role: "user", content: message }]);
		setSending(true);

		try {
			const response = await fetch("/api/chat", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ message }),
			});

			if (!response.ok || !response.body) {
				const data = await response.json().catch(() => ({}));
				toast.error(data.error ?? "Failed to get a response");
				return;
			}

			const citationsHeader = response.headers.get("X-Citations");
			const citations: Citation[] = citationsHeader
				? JSON.parse(decodeURIComponent(citationsHeader))
				: [];

			setMessages((prev) => [
				...prev,
				{ role: "assistant", content: "", citations },
			]);

			const reader = response.body.getReader();
			const decoder = new TextDecoder();
			try {
				while (true) {
					const { done, value } = await reader.read();
					if (done) break;
					const delta = decoder.decode(value, { stream: true });
					setMessages((prev) => {
						const next = [...prev];
						const last = next[next.length - 1];
						next[next.length - 1] = { ...last, content: last.content + delta };
						return next;
					});
				}
			} catch {
				// Distinguish "cut off mid-answer" from "finished normally" —
				// a dropped connection here previously looked identical to a
				// clean stream close, so the UI showed a partial answer with
				// no indication it wasn't the full response.
				setMessages((prev) => {
					const next = [...prev];
					const last = next[next.length - 1];
					next[next.length - 1] = { ...last, truncated: true };
					return next;
				});
				toast.error("Response was interrupted and may be incomplete.");
			}
		} catch {
			toast.error("Failed to get a response");
		} finally {
			setSending(false);
		}
	}

	return (
		<div className="mx-auto flex h-dvh w-full max-w-3xl flex-col gap-4 p-4">
			<header className="flex items-center justify-between">
				<div>
					<h1 className="font-semibold text-lg">Chat With Your Docs</h1>
					<p className="text-muted-foreground text-sm">
						Upload a PDF or text file, then ask questions grounded in its
						content.
					</p>
				</div>
				<div>
					<input
						ref={fileInputRef}
						type="file"
						accept=".pdf,.txt,application/pdf,text/plain"
						className="hidden"
						onChange={(e) => {
							const file = e.target.files?.[0];
							if (file) handleUpload(file);
						}}
					/>
					<Button
						variant="outline"
						disabled={uploading}
						onClick={() => fileInputRef.current?.click()}
					>
						{uploading ? <Loader2 className="animate-spin" /> : <Upload />}
						Upload document
					</Button>
				</div>
			</header>

			{documents.length > 0 && (
				<div className="flex flex-wrap gap-2">
					{documents.map((doc) => (
						<Badge key={doc.id} variant="secondary" className="gap-1">
							<FileText className="size-3" />
							{doc.filename} · {pluralize(doc.chunkCount, "chunk")}
						</Badge>
					))}
				</div>
			)}

			<Card className="flex min-h-0 flex-1 flex-col p-0">
				<ScrollArea className="min-h-0 flex-1 p-4">
					{messages.length === 0 ? (
						<p className="text-muted-foreground text-sm">
							{documents.length === 0
								? "Upload a document to get started."
								: "Ask a question about the uploaded document(s)."}
						</p>
					) : (
						<div className="flex flex-col gap-4">
							{messages.map((message, i) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: message order never mutates
								<MessageBubble key={i} message={message} />
							))}
							{sending && messages.at(-1)?.role === "user" && (
								<div className="flex items-center gap-2 text-muted-foreground text-sm">
									<Loader2 className="size-3 animate-spin" />
									Thinking…
								</div>
							)}
						</div>
					)}
				</ScrollArea>

				<form
					onSubmit={handleSend}
					className="flex items-end gap-2 border-t p-3"
				>
					<Textarea
						value={input}
						onChange={(e) => setInput(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter" && !e.shiftKey) {
								e.preventDefault();
								handleSend(e);
							}
						}}
						placeholder="Ask a question about your documents…"
						className="min-h-10 resize-none"
						rows={1}
					/>
					<Button
						type="submit"
						disabled={sending || !input.trim()}
						aria-label="Send message"
					>
						<Send />
					</Button>
				</form>
			</Card>
		</div>
	);
}

function MessageBubble({ message }: { message: ChatMessage }) {
	const isUser = message.role === "user";
	return (
		<div
			className={`flex flex-col gap-1 ${isUser ? "items-end" : "items-start"}`}
		>
			<div
				className={`max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 text-sm ${
					isUser ? "bg-primary text-primary-foreground" : "bg-muted"
				}`}
			>
				{message.content || <span className="text-muted-foreground">…</span>}
			</div>
			{message.truncated && (
				<span className="text-muted-foreground text-xs italic">
					Response was interrupted — may be incomplete.
				</span>
			)}
			{message.citations && message.citations.length > 0 && (
				<div className="flex flex-wrap gap-1">
					{message.citations.map((citation, i) => (
						<Badge key={citation.id} variant="outline" className="text-xs">
							[{i + 1}] {citation.filename}
							{citation.page ? `, p.${citation.page}` : ""} ·{" "}
							{citation.score.toFixed(2)}
						</Badge>
					))}
				</div>
			)}
		</div>
	);
}
