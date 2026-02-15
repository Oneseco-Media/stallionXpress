import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { getUncachableGmailClient } from "./gmailClient";

export const forwardEmailTool = createTool({
  id: "forward-email-gmail",
  description:
    "Forwards an email to a specified recipient via Gmail. Used for routing emails to support teams, sales teams, or Google Groups based on hashtag triggers.",
  inputSchema: z.object({
    to: z.string().describe("Recipient email address to forward to"),
    subject: z.string().describe("Email subject line"),
    body: z.string().describe("Email body content"),
    originalFrom: z
      .string()
      .optional()
      .describe("Original sender for attribution"),
  }),
  outputSchema: z.object({
    sent: z.boolean(),
    gmailMessageId: z.string(),
    recipient: z.string(),
  }),
  execute: async (inputData, context) => {
    const mastra = context?.mastra;
    const logger = mastra?.getLogger();
    logger?.info("📤 [forwardEmailTool] Forwarding email via Gmail...", {
      to: inputData.to,
      subject: inputData.subject,
    });

    const gmail = await getUncachableGmailClient();

    const forwardBody = inputData.originalFrom
      ? `---------- Forwarded message ----------\nFrom: ${inputData.originalFrom}\nSubject: ${inputData.subject}\n\n${inputData.body}`
      : inputData.body;

    const rawMessage = [
      `To: ${inputData.to}`,
      `Subject: Fwd: ${inputData.subject}`,
      `Content-Type: text/plain; charset="UTF-8"`,
      "",
      forwardBody,
    ].join("\n");

    const encodedMessage = Buffer.from(rawMessage)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

    const result = await gmail.users.messages.send({
      userId: "me",
      requestBody: {
        raw: encodedMessage,
      },
    });

    logger?.info("✅ [forwardEmailTool] Email forwarded successfully", {
      gmailMessageId: result.data.id,
      recipient: inputData.to,
    });

    return {
      sent: true,
      gmailMessageId: result.data.id || "",
      recipient: inputData.to,
    };
  },
});
