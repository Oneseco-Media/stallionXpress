import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { getUncachableAgentMailClient } from "./agentmailClient";

export const replyEmailTool = createTool({
  id: "reply-email-agentmail",
  description:
    "Sends an auto-reply to the original sender via AgentMail. Used for sending automated responses based on hashtag triggers in the subject line.",
  inputSchema: z.object({
    inboxId: z.string().describe("The AgentMail inbox ID"),
    messageId: z.string().describe("The original message ID to reply to"),
    replyText: z
      .string()
      .describe("The text content of the auto-reply message"),
  }),
  outputSchema: z.object({
    replied: z.boolean(),
    replyMessageId: z.string(),
  }),
  execute: async (inputData, context) => {
    const mastra = context?.mastra;
    const logger = mastra?.getLogger();
    logger?.info("💬 [replyEmailTool] Sending auto-reply via AgentMail...", {
      inboxId: inputData.inboxId,
      messageId: inputData.messageId,
    });

    const client = await getUncachableAgentMailClient();

    const result = await client.inboxes.messages.reply(
      inputData.inboxId,
      inputData.messageId,
      {
        text: inputData.replyText,
      },
    );

    const replyId = result.messageId || "";

    logger?.info("✅ [replyEmailTool] Auto-reply sent successfully", {
      replyMessageId: replyId,
    });

    return {
      replied: true,
      replyMessageId: replyId,
    };
  },
});
