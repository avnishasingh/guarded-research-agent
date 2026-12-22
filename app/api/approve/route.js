import { promises as fs } from "fs";
import path from "path";
import { takePending } from "../../../lib/pending.js";

// GUARDRAIL 4: this is the ONLY place where the publish action actually runs,
// and it runs only after a person clicks Approve. Each request can be used once.
export async function POST(req) {
  const { id, decision } = await req.json().catch(() => ({}));
  const pending = takePending(String(id || ""));
  if (!pending) {
    return Response.json(
      { error: "This approval request is unknown, already used, or expired." },
      { status: 404 }
    );
  }

  const dir = path.join(process.cwd(), "published");
  await fs.mkdir(dir, { recursive: true });

  const approved = decision === "approve";
  const audit = {
    time: new Date().toISOString(),
    action: pending.action,
    title: pending.title,
    decision: approved ? "approved" : "rejected",
    file: approved ? `published/${pending.filename}` : null,
  };
  await fs.appendFile(path.join(dir, "audit-log.jsonl"), JSON.stringify(audit) + "\n", "utf-8");

  if (!approved) {
    return Response.json({ status: "rejected", message: "Rejected. Nothing was published." });
  }

  const footer = `\n---\nPublished after human approval on ${audit.time}.\n`;
  await fs.writeFile(path.join(dir, pending.filename), pending.markdown + footer, "utf-8");
  return Response.json({
    status: "published",
    message: `Approved. Published to published/${pending.filename}`,
    file: audit.file,
  });
}
