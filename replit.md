# Email Routing Automation

## Overview
A Cloudflare-style mail routing automation that processes incoming emails based on hashtag triggers in subject lines. Uses AgentMail for receiving emails, Gmail for forwarding, and an AI agent for intelligent routing decisions.

## Recent Changes
- 2026-02-15: Initial build of email routing automation
  - Created AgentMail + Gmail client integrations
  - Built tools: fetchInbox, forwardEmail, replyEmail, logRouting
  - Created email routing agent with hashtag-based instructions
  - Built 3-step workflow: fetch → parse → route
  - Set up PostgreSQL table for routing logs
  - Configured cron trigger (every 5 minutes by default)

## Project Architecture
- **Trigger**: Time-based cron (every 5 min, configurable via SCHEDULE_CRON_EXPRESSION)
- **Workflow**: email-routing-workflow (fetch-new-emails → parse-subject-line-for-hashtags → route-emails)
- **Agent**: emailRoutingAgent (GPT-4o, equipped with 4 tools)
- **Tools**:
  - fetch-inbox-messages: Reads AgentMail inbox
  - forward-email-gmail: Forwards emails via Gmail API
  - reply-email-agentmail: Sends auto-replies via AgentMail
  - log-email-routing: Logs routing actions to PostgreSQL
- **Database**: email_routing_logs table for audit trail

## Key Files
- `src/mastra/index.ts` - Main Mastra instance with cron registration
- `src/mastra/agents/agent.ts` - Email routing agent
- `src/mastra/workflows/workflow.ts` - 3-step routing workflow
- `src/mastra/tools/` - All automation tools
- `src/mastra/tools/agentmailClient.ts` - AgentMail SDK client
- `src/mastra/tools/gmailClient.ts` - Gmail API client

## Hashtag Routing Rules
- #support → Forward to SUPPORT_EMAIL
- #sales → Forward to SALES_EMAIL
- #projectx → Forward to PROJECTX_EMAIL
- #task → Create follow-up task record
- No hashtag → Archive/log as no action

## Environment Variables
- SCHEDULE_CRON_EXPRESSION: Cron schedule (default: */5 * * * *)
- SUPPORT_EMAIL: Support team email
- SALES_EMAIL: Sales team email
- PROJECTX_EMAIL: Project X group email

## User Preferences
- Stack: Agent Stack (Mastra framework)
- Email services: Gmail + AgentMail
- Routing: Hashtag-based subject line triggers
