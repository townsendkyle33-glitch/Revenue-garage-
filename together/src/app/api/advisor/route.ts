import { z } from "zod";
import { answer } from "@/lib/advisor/builtin";
import { askClaude } from "@/lib/server/advisor";
import { env } from "@/lib/server/env";
import { loadHousehold } from "@/lib/server/load";
import { ok, rateLimit, requireMember, route } from "@/lib/server/route";
import { userClient } from "@/lib/server/supabase";

export const maxDuration = 60;
export const POST = route(z.object({ messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(4000) })).min(1).max(20) }).refine((b) => b.messages[0].role === "user" && b.messages.at(-1)!.role === "user"), async ({ messages }) => {
  const me = await requireMember();
  await rateLimit(`advisor:${me.userId}`, 40, 3600);
  const ctx = await loadHousehold(await userClient(), me.householdId); // the person's own access, not the server's
  const builtin = (note?: string) => ok({ ...answer(messages.at(-1)!.content, ctx), proposals: [], engine: "builtin", note });
  if (!env.anthropic() || !ctx.data.households[0].ai_enabled) return builtin();
  try { return ok({ ...(await askClaude(messages, ctx)), engine: "ai" }); }
  catch (e) { console.error("[advisor]", e instanceof Error ? e.name : "error"); return builtin("The AI service didn't respond, so this is the built-in answer."); }
});
