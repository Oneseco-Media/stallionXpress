import { createStep, createWorkflow } from "../inngest";
import { z } from "zod";
import { automationAgent } from "../agents/agent";
import { getUncachableAgentMailClient } from "../tools/agentmailClient";
import pg from "pg";

const { Pool } = pg;

const emailDataSchema = z.object({
  messageId: z.string(),
  inboxId: z.string(),
  threadId: z.string(),
  from: z.string(),
  to: z.array(z.string()),
  subject: z.string(),
  text: z.string(),
  html: z.string(),
  timestamp: z.string(),
  hashtags: z.array(z.string()),
});

const routingResultSchema = z.object({
  messageId: z.string(),
  subject: z.string(),
  hashtags: z.array(z.string()),
  actionTaken: z.string(),
  details: z.string(),
});

const fetchNewEmails = createStep({
  id: "fetch-new-emails",
  description:
    "Fetches new unprocessed emails from the AgentMail inbox and returns them for processing",
  inputSchema: z.object({}) as any,
  outputSchema: z.object({
    emails: z.array(emailDataSchema),
    totalFound: z.number(),
    inboxId: z.string(),
  }),
  execute: async ({ mastra }) => {
    const logger = mastra?.getLogger();
    logger?.info("📬 [Step: fetch-new-emails] Starting email fetch...");

    const client = await getUncachableAgentMailClient();

    const inboxesResponse = await client.inboxes.list();
    const inboxes = inboxesResponse.inboxes || [];

    let inboxId: string;
    if (inboxes.length === 0) {
      logger?.info(
        "📬 [Step: fetch-new-emails] No inboxes found, creating one...",
      );
      const newInbox = await client.inboxes.create({});
      inboxId = newInbox.inboxId;
    } else {
      inboxId = inboxes[0].inboxId;
    }

    logger?.info("📬 [Step: fetch-new-emails] Using inbox:", { inboxId });

    const messagesResponse = await client.inboxes.messages.list(inboxId);
    const allMessages = messagesResponse.messages || [];

    logger?.info("📬 [Step: fetch-new-emails] Messages found:", {
      count: allMessages.length,
    });

    let processedIds: Set<string> = new Set();
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    try {
      const result = await pool.query(
        "SELECT message_id FROM email_routing_logs"
      );
      processedIds = new Set(result.rows.map((r: any) => r.message_id));
      logger?.info("📬 [Step: fetch-new-emails] Already processed messages:", {
        count: processedIds.size,
      });
    } catch (err) {
      logger?.info("📬 [Step: fetch-new-emails] Could not check processed IDs, processing all");
    } finally {
      await pool.end();
    }

    const unprocessedMessages = allMessages.filter((msg: any) => {
      const id = msg.messageId || msg.message_id || "";
      return id && !processedIds.has(id);
    });

    logger?.info("📬 [Step: fetch-new-emails] New unprocessed messages:", {
      count: unprocessedMessages.length,
    });

    const emails = unprocessedMessages.slice(0, 20).map((msg: any) => {
      const subject = msg.subject || "(no subject)";
      const hashtagRegex = /#\w+/g;
      const hashtags = (subject.match(hashtagRegex) || []).map((h: string) =>
        h.toLowerCase(),
      );

      return {
        messageId: msg.messageId || msg.message_id || "",
        inboxId: msg.inboxId || msg.inbox_id || inboxId,
        threadId: msg.threadId || msg.thread_id || "",
        from:
          typeof msg.from === "string"
            ? msg.from
            : msg.from?.address || String(msg.from || ""),
        to: Array.isArray(msg.to)
          ? msg.to.map((t: any) => (typeof t === "string" ? t : t?.address || ""))
          : [],
        subject,
        text: msg.text || "",
        html: msg.html || "",
        timestamp: msg.timestamp || msg.createdAt || new Date().toISOString(),
        hashtags,
      };
    });

    logger?.info("✅ [Step: fetch-new-emails] Emails prepared for routing:", {
      count: emails.length,
    });

    return {
      emails,
      totalFound: emails.length,
      inboxId,
    };
  },
});

const parseSubjectLineForHashtags = createStep({
  id: "parse-subject-line-for-hashtags",
  description:
    "Extracts hashtags from the email subject lines and categorizes emails for routing",
  inputSchema: z.object({
    emails: z.array(emailDataSchema),
    totalFound: z.number(),
    inboxId: z.string(),
  }),
  outputSchema: z.object({
    supportEmails: z.array(emailDataSchema),
    salesEmails: z.array(emailDataSchema),
    projectxEmails: z.array(emailDataSchema),
    taskEmails: z.array(emailDataSchema),
    noHashtagEmails: z.array(emailDataSchema),
    summary: z.string(),
  }),
  execute: async ({ inputData, mastra }) => {
    const logger = mastra?.getLogger();
    logger?.info(
      "🔍 [Step: parse-subject-line-for-hashtags] Parsing hashtags from emails...",
      { totalEmails: inputData.emails.length },
    );

    const supportEmails: z.infer<typeof emailDataSchema>[] = [];
    const salesEmails: z.infer<typeof emailDataSchema>[] = [];
    const projectxEmails: z.infer<typeof emailDataSchema>[] = [];
    const taskEmails: z.infer<typeof emailDataSchema>[] = [];
    const noHashtagEmails: z.infer<typeof emailDataSchema>[] = [];

    for (const email of inputData.emails) {
      const hashtags = email.hashtags;
      logger?.info(
        "🔍 [Step: parse-subject-line-for-hashtags] Processing email:",
        { subject: email.subject, hashtags },
      );

      let categorized = false;

      if (hashtags.includes("#support")) {
        supportEmails.push(email);
        categorized = true;
      }
      if (hashtags.includes("#sales")) {
        salesEmails.push(email);
        categorized = true;
      }
      if (hashtags.includes("#projectx")) {
        projectxEmails.push(email);
        categorized = true;
      }
      if (hashtags.includes("#task")) {
        taskEmails.push(email);
        categorized = true;
      }

      if (!categorized) {
        noHashtagEmails.push(email);
      }
    }

    const summary = `Parsed ${inputData.emails.length} emails: ${supportEmails.length} support, ${salesEmails.length} sales, ${projectxEmails.length} projectx, ${taskEmails.length} task, ${noHashtagEmails.length} no hashtag`;

    logger?.info(
      "✅ [Step: parse-subject-line-for-hashtags] Categorization complete:",
      { summary },
    );

    return {
      supportEmails,
      salesEmails,
      projectxEmails,
      taskEmails,
      noHashtagEmails,
      summary,
    };
  },
});

const routeEmails = createStep({
  id: "route-emails",
  description:
    "Routes all categorized emails using the AI agent to forward via Gmail, send auto-replies, and log actions",
  inputSchema: z.object({
    supportEmails: z.array(emailDataSchema),
    salesEmails: z.array(emailDataSchema),
    projectxEmails: z.array(emailDataSchema),
    taskEmails: z.array(emailDataSchema),
    noHashtagEmails: z.array(emailDataSchema),
    summary: z.string(),
  }),
  outputSchema: z.object({
    results: z.array(routingResultSchema),
    totalProcessed: z.number(),
    routingSummary: z.string(),
  }),
  execute: async ({ inputData, mastra }) => {
    const logger = mastra?.getLogger();
    logger?.info("🚀 [Step: route-emails] Starting email routing...", {
      summary: inputData.summary,
    });

    const results: z.infer<typeof routingResultSchema>[] = [];

    const supportEmail =
      process.env.SUPPORT_EMAIL || "support@example.com";
    const salesEmail =
      process.env.SALES_EMAIL || "sales@example.com";
    const projectxEmail =
      process.env.PROJECTX_EMAIL || "projectx@example.com";

    const allCategorized = [
      ...inputData.supportEmails.map((e) => ({
        email: e,
        category: "support",
        targetEmail: supportEmail,
      })),
      ...inputData.salesEmails.map((e) => ({
        email: e,
        category: "sales",
        targetEmail: salesEmail,
      })),
      ...inputData.projectxEmails.map((e) => ({
        email: e,
        category: "projectx",
        targetEmail: projectxEmail,
      })),
      ...inputData.taskEmails.map((e) => ({
        email: e,
        category: "task",
        targetEmail: "",
      })),
      ...inputData.noHashtagEmails.map((e) => ({
        email: e,
        category: "no_hashtag",
        targetEmail: "",
      })),
    ];

    if (allCategorized.length === 0) {
      logger?.info(
        "📭 [Step: route-emails] No emails to process. Inbox is empty.",
      );
      return {
        results: [],
        totalProcessed: 0,
        routingSummary: "No emails found to process.",
      };
    }

    for (const item of allCategorized) {
      const { email, category, targetEmail } = item;

      logger?.info("🔄 [Step: route-emails] Routing email:", {
        subject: email.subject,
        category,
        targetEmail,
      });

      const prompt = `Process this email and take the appropriate routing action.

Email Details:
- Message ID: ${email.messageId}
- Inbox ID: ${email.inboxId}
- From: ${email.from}
- Subject: ${email.subject}
- Body: ${email.text || "(empty body)"}
- Hashtags found: ${email.hashtags.join(", ") || "none"}
- Category: ${category}
${targetEmail ? `- Forward to: ${targetEmail}` : ""}

Actions to take based on category "${category}":
${
  category === "support"
    ? `1. Forward the email to ${targetEmail} using the forward-email-gmail tool with to="${targetEmail}", subject="${email.subject}", body="${email.text}", originalFrom="${email.from}"
2. Send an auto-reply using reply-email-agentmail tool with inboxId="${email.inboxId}", messageId="${email.messageId}", replyText="Thank you for contacting support. Your message has been routed to our support team and we'll get back to you shortly."
3. Log the action using log-email-routing tool with messageId="${email.messageId}", inboxId="${email.inboxId}", fromAddress="${email.from}", subject="${email.subject}", hashtags=${JSON.stringify(email.hashtags)}, actionTaken="forwarded_to_support", actionDetails="Forwarded to ${targetEmail}"`
    : category === "sales"
      ? `1. Forward the email to ${targetEmail} using the forward-email-gmail tool with to="${targetEmail}", subject="${email.subject}", body="${email.text}", originalFrom="${email.from}"
2. Send an auto-reply using reply-email-agentmail tool with inboxId="${email.inboxId}", messageId="${email.messageId}", replyText="Thank you for your sales inquiry. Our sales team has been notified and will reach out to you soon."
3. Log the action using log-email-routing tool with messageId="${email.messageId}", inboxId="${email.inboxId}", fromAddress="${email.from}", subject="${email.subject}", hashtags=${JSON.stringify(email.hashtags)}, actionTaken="forwarded_to_sales", actionDetails="Forwarded to ${targetEmail}"`
      : category === "projectx"
        ? `1. Forward the email to ${targetEmail} using the forward-email-gmail tool with to="${targetEmail}", subject="${email.subject}", body="${email.text}", originalFrom="${email.from}"
2. Send an auto-reply using reply-email-agentmail tool with inboxId="${email.inboxId}", messageId="${email.messageId}", replyText="Your message has been forwarded to the Project X team for review and collaboration."
3. Log the action using log-email-routing tool with messageId="${email.messageId}", inboxId="${email.inboxId}", fromAddress="${email.from}", subject="${email.subject}", hashtags=${JSON.stringify(email.hashtags)}, actionTaken="forwarded_to_projectx", actionDetails="Forwarded to ${targetEmail}"`
        : category === "task"
          ? `1. Send an auto-reply using reply-email-agentmail tool with inboxId="${email.inboxId}", messageId="${email.messageId}", replyText="A follow-up task has been created for your request. We'll track this and ensure timely completion."
2. Log the action using log-email-routing tool with messageId="${email.messageId}", inboxId="${email.inboxId}", fromAddress="${email.from}", subject="${email.subject}", hashtags=${JSON.stringify(email.hashtags)}, actionTaken="task_created", actionDetails="Follow-up task created"`
          : `1. Log the action using log-email-routing tool with messageId="${email.messageId}", inboxId="${email.inboxId}", fromAddress="${email.from}", subject="${email.subject}", hashtags=${JSON.stringify(email.hashtags)}, actionTaken="archived_no_hashtag", actionDetails="No relevant hashtag found, email archived"`
}

Execute ALL the actions listed above using the tools. Do not skip any step.`;

      try {
        const response = await automationAgent.generate(
          [{ role: "user", content: prompt }],
          { maxSteps: 5 },
        );

        logger?.info("✅ [Step: route-emails] Email routed:", {
          subject: email.subject,
          category,
          response: response.text?.substring(0, 200),
        });

        results.push({
          messageId: email.messageId,
          subject: email.subject,
          hashtags: email.hashtags,
          actionTaken: category,
          details: response.text || "Routing completed",
        });
      } catch (err: any) {
        logger?.error("❌ [Step: route-emails] Error routing email:", {
          subject: email.subject,
          category,
          errorMessage: err?.message || String(err),
        });

        results.push({
          messageId: email.messageId,
          subject: email.subject,
          hashtags: email.hashtags,
          actionTaken: `error_${category}`,
          details: `Error: ${err?.message || String(err)}`,
        });
      }
    }

    const routingSummary = `Processed ${results.length} emails: ${results.filter((r) => !r.actionTaken.startsWith("error")).length} successful, ${results.filter((r) => r.actionTaken.startsWith("error")).length} errors`;

    logger?.info("✅ [Step: route-emails] All routing complete:", {
      routingSummary,
    });

    return {
      results,
      totalProcessed: results.length,
      routingSummary,
    };
  },
});

export const automationWorkflow = createWorkflow({
  id: "email-routing-workflow",
  inputSchema: z.object({}) as any,
  outputSchema: z.object({
    results: z.array(routingResultSchema),
    totalProcessed: z.number(),
    routingSummary: z.string(),
  }),
})
  .then(fetchNewEmails as any)
  .then(parseSubjectLineForHashtags as any)
  .then(routeEmails as any)
  .commit();
