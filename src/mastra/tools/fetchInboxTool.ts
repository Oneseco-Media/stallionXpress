import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { getUncachableAgentMailClient } from "./agentmailClient";

export const fetchInboxTool = createTool({
  id: "fetch-inbox-messages",
  description:
    "Fetches unread messages from the AgentMail inbox. Returns a list of messages with their subject lines, sender info, and body content.",
  inputSchema: z.object({
    maxMessages: z
      .number()
      .optional()
      .default(20)
      .describe("Maximum number of messages to fetch"),
  }),
  outputSchema: z.object({
    messages: z.array(
      z.object({
        messageId: z.string(),
        inboxId: z.string(),
        threadId: z.string(),
        from: z.string(),
        to: z.array(z.string()),
        subject: z.string(),
        text: z.string(),
        html: z.string(),
        timestamp: z.string(),
      }),
    ),
    inboxId: z.string(),
    totalFetched: z.number(),
  }),
  execute: async (inputData, context) => {
    const mastra = context?.mastra;
    const logger = mastra?.getLogger();
    logger?.info("📬 [fetchInboxTool] Starting inbox fetch...");

    const client = await getUncachableAgentMailClient();

    logger?.info("📬 [fetchInboxTool] Listing inboxes...");
    const inboxesResponse = await client.inboxes.list();
    const inboxes = inboxesResponse.inboxes || [];

    if (inboxes.length === 0) {
      logger?.info(
        "📬 [fetchInboxTool] No inboxes found, creating a new one...",
      );
      const newInbox = await client.inboxes.create({});
      const inboxId = newInbox.inboxId;
      logger?.info("📬 [fetchInboxTool] Created inbox:", { inboxId });
      return { messages: [], inboxId, totalFetched: 0 };
    }

    const inboxId = inboxes[0].inboxId;
    logger?.info("📬 [fetchInboxTool] Using inbox:", { inboxId });

    const messagesResponse = await client.inboxes.messages.list(inboxId);
    const allMessages = messagesResponse.messages || [];

    logger?.info("📬 [fetchInboxTool] Found messages:", {
      count: allMessages.length,
    });

    const messagesToProcess = allMessages.slice(0, inputData.maxMessages);

    const formattedMessages = messagesToProcess.map((msg: any) => ({
      messageId: msg.messageId || "",
      inboxId: msg.inboxId || inboxId,
      threadId: msg.threadId || "",
      from:
        typeof msg.from === "string"
          ? msg.from
          : (msg.from?.address || String(msg.from || "")),
      to: Array.isArray(msg.to)
        ? msg.to.map((t: any) => (typeof t === "string" ? t : t?.address || ""))
        : [],
      subject: msg.subject || "(no subject)",
      text: msg.text || "",
      html: msg.html || "",
      timestamp: msg.timestamp
        ? String(msg.timestamp)
        : msg.createdAt
          ? String(msg.createdAt)
          : new Date().toISOString(),
    }));

    logger?.info("✅ [fetchInboxTool] Completed. Messages to process:", {
      count: formattedMessages.length,
    });

    return {
      messages: formattedMessages,
      inboxId,
      totalFetched: formattedMessages.length,
    };
  },
});
