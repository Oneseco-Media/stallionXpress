import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import pg from "pg";

const { Pool } = pg;

function getPool() {
  return new Pool({
    connectionString: process.env.DATABASE_URL,
  });
}

export const logRoutingTool = createTool({
  id: "log-email-routing",
  description:
    "Logs email routing actions to the database for tracking and auditing purposes. Records which emails were processed, what hashtags were found, and what actions were taken.",
  inputSchema: z.object({
    messageId: z.string().describe("The email message ID"),
    inboxId: z.string().describe("The inbox ID"),
    fromAddress: z.string().describe("The sender email address"),
    subject: z.string().describe("The email subject line"),
    hashtags: z.array(z.string()).describe("Hashtags found in the subject"),
    actionTaken: z
      .string()
      .describe(
        "Description of the routing action taken (e.g., forwarded_to_support, auto_replied, archived)",
      ),
    actionDetails: z
      .string()
      .optional()
      .describe("Additional details about the action"),
  }),
  outputSchema: z.object({
    logged: z.boolean(),
    logId: z.number(),
  }),
  execute: async (inputData, context) => {
    const mastra = context?.mastra;
    const logger = mastra?.getLogger();
    logger?.info("📝 [logRoutingTool] Logging routing action...", {
      messageId: inputData.messageId,
      actionTaken: inputData.actionTaken,
    });

    const pool = getPool();

    try {
      const result = await pool.query(
        `INSERT INTO email_routing_logs (message_id, inbox_id, from_address, subject, hashtags, action_taken, action_details)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id`,
        [
          inputData.messageId,
          inputData.inboxId,
          inputData.fromAddress,
          inputData.subject,
          inputData.hashtags,
          inputData.actionTaken,
          inputData.actionDetails || null,
        ],
      );

      const logId = result.rows[0]?.id || 0;

      logger?.info("✅ [logRoutingTool] Routing action logged", { logId });

      return {
        logged: true,
        logId,
      };
    } finally {
      await pool.end();
    }
  },
});
