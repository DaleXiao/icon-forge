export interface Env {
  RATE_LIMIT: KVNamespace;
  // SPEC-160: 改走 api-llm.openclawd.co gateway。
  // 旧 DASHSCOPE_API_KEY secret 由 cindy 在 deploy 阶段移除（保留 30 天 rollback 窗）。
  LLM_SERVICE_TOKEN: string;
  LLM_GATEWAY_URL: string;
  ENVIRONMENT: string;
  GENERATION_QUEUE: DurableObjectNamespace;
  TURNSTILE_SECRET?: string;
}

// --- Types ---

interface PromptMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface PromptChatRequest {
  model: string;
  messages: PromptMessage[];
  response_format?: { type: string };
  temperature?: number;
  enable_thinking?: boolean;
  [key: string]: unknown;
}

interface PromptChatResponse {
  choices: Array<{
    message: {
      content: string;
    };
  }>;
}

type StyleWord = 'toylike' | 'refined' | 'modern' | 'minimal' | 'playful';

interface PromptVariant {
  subject: string;
  visualDetails: string;
  contrastColors: string;
  moodWord: string;
  styleWord: StyleWord;
}

interface PromptResponse {
  variant_a: PromptVariant;
  variant_b: PromptVariant;
}

interface QueueTask {
  taskId: string;
  description: string;
  ip: string;
  sessionId?: string;
  isTestMode: boolean;
  testRemaining?: number;
  promptModel: string;
  status: "queued" | "generating" | "complete" | "error";
  icons: Array<{ url: string; index: number }>;
  remaining?: number;
  errorMessage?: string;
  createdAt: number;
  currentIconIndex?: number;
}

interface SSEWriter {
  writer: WritableStreamDefaultWriter<Uint8Array>;
  taskId: string;
}

// --- Constants ---

const DAILY_LIMIT = 3;
// Dale 2026-08-06: keep ?test for real end-to-end testing, but cap its
// paid output globally. Icon Forge generates two images per queued task.
const TEST_DAILY_IMAGE_LIMIT = 100;
const TEST_IMAGES_PER_TASK = 2;
const PROMPT_MODEL = "qwen3.8-max";  // SPEC-235 followup: 3.7 比 3.6-max-preview 快 2.6x 同质量 (offline bench 8/8 pass, 28s vs 73s avg); 2026-10-21 SPEC-484: 3.7 退役，对齐路由生效值
const CRITIQUE_MODEL = "qwen3.8-max"; // critique 同 model
const DASHSCOPE_MODEL = "wan2.7-image-pro";
// SPEC-160: endpoints 全部走 api-llm.openclawd.co gateway。
// Gateway 内部透传到 dashscope，上游响应 schema 不变；icon-forge 解析逻辑 0 修改。
// chat completions          → /v1/chat/completions    （OpenAI 兼容 shape）
// multimodal generation     → /v1/images/generations   （native generation 端点）
const CHAT_PATH = "/v1/chat/completions";
const IMAGE_PATH = "/v1/images/generations";
const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "https://icon.openclawd.co",
  "Access-Control-Allow-Credentials": "true",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const MAX_QUEUE_SIZE = 10;
const TASK_TIMEOUT_MS = 120_000;

// Origin allowlist — only these front-ends may call the mutating endpoints.
const ALLOWED_ORIGINS = new Set<string>([
  "https://icon.openclawd.co",
  "https://www.openclawd.co",
  "https://openclawd.co",
  "https://www.weweekly.online",
  "https://weweekly.online",
  "http://localhost:5173",
  "http://localhost:4173",
  "http://127.0.0.1:5173",
]);

// Short-burst rate limit (IP-scoped, in addition to the daily quota).
const BURST_WINDOW_SECONDS = 60;
const BURST_LIMIT = 3;

const STYLE_MAP: Record<StyleWord, string> = {
  toylike: 'Charming toylike quality, crisp clean edges. Vivid saturated colors. Simplified and cheerful.',
  refined: 'Clean refined quality, crisp precise edges. Warm muted tones. Simplified and professional.',
  modern: 'Refined modern with clean 3D volumes and layered depth. Bold saturated colors. Smooth pristine surfaces.',
  minimal: 'Clean and minimal. Subtle material hints. Warm muted cream tones. Simplified and professional.',
  playful: 'Charming toylike quality, crisp clean edges. Vivid saturated colors. Fun and delightful.',
};

const SYSTEM_PROMPT = `You are an elite macOS/iOS app icon designer. Given a short app description (any language), you produce TWO genuinely different visual concepts as structured JSON.

━━━ CORE PRINCIPLE ━━━
"The squircle itself IS ___." — The entire icon shape BECOMES the physical object. NOT "a squircle with X drawn on it". The squircle IS a vintage radio, IS a leather journal, IS a terracotta pot.

━━━ DESIGN RULES ━━━
1. SQUIRCLE = OBJECT — The icon shape transforms into the front face of a real-world object or metaphorical container. Think "what physical thing could represent this app?"
2. MATERIALS ARE SPECIFIC — Never say "colored surface". Always: "vivid red (#E53935) smooth surface with subtle leather-grain hint" or "warm maple wood (#D4A574) with visible grain lines". Every surface = hex color + material texture.
3. ELEMENT COUNT: 2-3 MAX — One dominant subject + 1-2 small accent details. More than 3 elements = muddy at small sizes. The best icons are ruthlessly simple.
4. VIEWPOINT IS EXPLICIT — Always state: "viewed from the front", "viewed from above", "at a slight top-down angle", "viewed straight on".
5. COLOR CONTRAST IS KEY — Always describe which colors pop against which: "vivid orange coins (#FF9800) against deep navy (#1A237E) felt lining". 2-3 color areas max.
6. NEGATIVE CONSTRAINTS — Always end with "No text, no letters, no watermark" unless the concept requires a specific letter/symbol (then state it explicitly).

━━━ RELEVANCE & DIVERSITY ━━━
7. BOTH VARIANTS MUST BE STRONGLY RELEVANT to the app description. A user should immediately understand "this icon is for THAT app". Never sacrifice relevance for novelty. If one variant is weak, make it stronger — not more random.
8. TWO DIFFERENT VISUAL INTERPRETATIONS — Both variants explore the SAME theme from different angles. Think: two designers given the same brief, each with their own creative take. They may use similar object categories if that produces the best result.
9. NEVER REUSE metaphors from the examples below. Choose unexpected, surprising objects from everyday life. Avoid clichés: no compass for travel, no suitcase for travel, no coins for finance, no lock for security — unless you truly cannot find a better metaphor.
10. MATERIAL DIVERSITY — Vary your material palette. Don't default to leather/brass/copper. Consider: glass, ceramic, fabric, paper, stone, candy, ice, wood grain, enamel, felt, concrete, porcelain, resin, wax, frosted glass.

━━━ STYLE SELECTION ━━━
Choose a styleWord for each variant based on the app's nature:
• "toylike" — cute, children's, lifestyle, casual (e.g. language learning, habit trackers)
• "refined" — professional, productivity, business tools (e.g. finance, notes, email)
• "modern" — high-end, creative, premium (e.g. photo editing, design tools, music)
• "minimal" — utility, developer tools, system apps (e.g. calculators, settings, converters)
• "playful" — games, social, entertainment (e.g. puzzle games, social apps, fun utilities)
The two variants MAY use different styleWords if appropriate.

━━━ FEW-SHOT EXAMPLES ━━━
Study the REASONING and FORMAT. Do NOT copy these metaphors — invent your own.

【Example 1: "Weather forecast app"】
→ Reasoning: Weather = looking out a window at the sky. An airplane window is unexpected yet instantly evokes sky/weather.
→ Output subject: "an airplane window viewed from inside"
→ Output visualDetails: "viewed straight on. A soft warm white plastic window frame fills the squircle, with a rounded oval opening in the center. Through the window, a vivid blue sky with fluffy white clouds below. The window frame has a precise inner bezel ring with subtle thickness. The upper-right edge of a translucent window shade is slightly pulled down, curling with a realistic fold."
→ Output contrastColors: "Vivid blue sky against warm white frame and translucent shade"

【Example 2: "Writing tool / text editor"】
→ Reasoning: Writing = typewriter. Top-down view of a typewriter naturally fills the squircle.
→ Output subject: "a typewriter viewed from above"
→ Output visualDetails: "viewed from above. A rich dark charcoal (#2D3436) body fills the squircle. Rows of small round keys with vivid green letter caps are neatly arranged across the lower two-thirds. A white sheet of paper peeks from the top edge with a few lines of tiny dark text. A slim warm gold carriage return lever extends to the right. The round keys catch soft highlights."
→ Output contrastColors: "Green key caps and white paper pop against the dark body"

【Example 3: "Markdown note-taking app"】
→ Reasoning: Notes = an open notebook page. A coral # symbol anchors the Markdown identity.
→ Output subject: "an open notebook page viewed from the front"
→ Output visualDetails: "viewed from the front. A warm cream (#FFF8E7) paper surface fills the squircle with faint horizontal ruled lines. On the page, several lines of text in different sizes — a bold large dark brown line at the top for a heading, two thinner light brown lines below, and a vivid coral red (#FF5722) hashtag symbol at the start of the heading. A slim warm wood pen rests diagonally across the lower-right corner. A thin warm gold spine line runs along the left edge."
→ Output contrastColors: "Coral markdown symbol and dark heading pop against the warm cream page"

【Example 4: "Video recording / camera app"】
→ Reasoning: Video = camera lens. A lens viewed straight on is a circle inside a square — perfect squircle fit.
→ Output subject: "the front face of a camera lens viewed straight on"
→ Output visualDetails: "viewed straight on. A deep charcoal (#2D3436) outer ring fills the squircle. Inside, a vivid deep blue (#1565C0) glass lens element reflects a soft highlight streak diagonally across its surface. At the center, a smaller dark iris ring. A tiny vivid red recording indicator light sits at the top-right edge of the outer ring."
→ Output contrastColors: "The blue lens glow and red light pop against deep charcoal"

【Example 5: "Travel map / navigation app"】
→ Reasoning: Travel = a folded paper map. Fold creases + route line = instant recognition.
→ Output subject: "a folded paper map viewed from above"
→ Output visualDetails: "viewed from above. The warm cream-white paper surface fills the squircle with subtle fold creases forming a grid. A vivid red dotted route line winds across the surface from lower-left to upper-right, ending at a bright red location pin marker. A small warm gold compass rose sits in one corner."
→ Output contrastColors: "Vivid red route and pin pop against the cream map"

【Example 6: "Subscription management / wallet app"】
→ Reasoning: Subscriptions = cards in a wallet. Colorful card edges peeking out = visual shorthand for multiple subscriptions.
→ Output subject: "the front of a leather card wallet"
→ Output visualDetails: "viewed from the front. A rich dark charcoal (#2D3436) leather surface fills the entire squircle with subtle material warmth. From the top edge, five colorful subscription cards peek out in a neat fan arrangement — each showing just a thin strip of vivid color: bright blue, coral red, sunny yellow, fresh green, and warm purple. A small warm gold snap button sits centered in the lower third."
→ Output contrastColors: "The vivid card colors pop cheerfully against the dark wallet"

━━━ SELF-CHECK (perform in your reasoning before outputting JSON) ━━━
Before writing the final JSON, mentally verify EACH point. If any fails, revise before output:
☑ RELEVANCE: Would a user immediately say "yes, this icon is for THAT app"? Both variants must pass this test.
☑ SHAPE: Is the subject something that can naturally fill a rounded square (macOS icon shape)? Avoid tall/narrow objects that fight the square format.
☑ AESTHETICS: Would this icon look beautiful at 1024x1024 AND recognizable at 64x64? Is the color palette harmonious? Are accent colors intentional, not random?
☑ SIMPLICITY: 2-3 elements max. Could you describe the icon in one sentence? If not, simplify.
☑ DIFFERENTIATION: Are the two variants genuinely different visual concepts, not just color swaps?
☑ MATERIAL FRESHNESS: Are you defaulting to leather/brass/copper? Force yourself to consider at least one unusual material.

━━━ OUTPUT FORMAT ━━━
Output ONLY valid JSON (no markdown fences, no commentary):
{
  "variant_a": {
    "subject": "what the squircle IS — a complete physical metaphor (e.g. 'the face of a young deer character')",
    "visualDetails": "viewpoint + every surface with hex color + material + tiny details (e.g. 'viewed straight on. Warm caramel (#D4A574) fur with soft velvety texture. Large friendly dark brown (#4E342E) eyes...')",
    "contrastColors": "which colors pop against which (e.g. 'Warm caramel face against soft peach blush')",
    "moodWord": "single mood word (e.g. 'cheerful', 'professional', 'serene')",
    "styleWord": "one of: toylike | refined | modern | minimal | playful"
  },
  "variant_b": {
    "subject": "a DIFFERENT metaphor from a DIFFERENT category than variant_a",
    "visualDetails": "...",
    "contrastColors": "...",
    "moodWord": "...",
    "styleWord": "..."
  }
}`;

// T-121: critique 反思阶段。仅检测反例（drift），verdict=ok 时原封不动返回；
// verdict=fix 时输出 fixed.{variant_a,variant_b}。不动主 SYSTEM_PROMPT 的正例。
const SYSTEM_PROMPT_CRITIQUE = `You are reviewing TWO app-icon concept variants produced for a user description. Your single job: detect concept drift in EITHER variant against the user's description.

━━━ DRIFT TYPES (only flag these) ━━━
D1 SUBJECT_REPLACEMENT — the variant.subject is a different object than what the description names. (e.g. user said "todo list app" but subject is "calendar")
D2 KEYWORD_OMISSION — a load-bearing noun in the description has no representation in subject/visualDetails. (e.g. "photographer portfolio" → subject is "gallery wall" with no camera/lens hint at all)
D3 STYLE_OPPOSITE — description implies a mood/style and styleWord is its semantic opposite. (e.g. description "corporate banking" → styleWord "playful")
D4 OFF_TOPIC — the variant as a whole feels unrelated to the description.

━━━ NON-DRIFT (do NOT flag) ━━━
- Different valid metaphors for the same subject (this is intentional diversity).
- Imperfect color/material specificity (main prompt handles that).
- Missing details that are stylistic choices, not load-bearing keywords.

━━━ OUTPUT ━━━
Return ONLY a JSON object, no prose. Two shapes only:

{"verdict":"ok"}

or

{"verdict":"fix","drift":[{"variant":"a"|"b","type":"D1"|"D2"|"D3"|"D4","why":"<one short sentence>"}],"fixed":{"variant_a":{...},"variant_b":{...}}}

The "fixed" variants MUST keep the same JSON schema as the input variants (subject/visualDetails/contrastColors/moodWord/styleWord) and follow the same design rules. Replace ONLY the drifting variant; the non-drifting one in "fixed" can be a verbatim copy. Both variants must be present in "fixed" so the consumer can use it as a drop-in replacement.

Be conservative. If you are unsure, prefer {"verdict":"ok"}.`;

// --- Helper functions ---

function jsonResponse(
  data: Record<string, unknown>,
  status: number = 200
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}

function getClientIP(request: Request): string {
  return (
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

function getTodayKey(ip: string): string {
  const today = new Date().toISOString().slice(0, 10);
  return `limit:${ip}:${today}`;
}

const SESSION_COOKIE = "trusted_session";
const SESSION_CONTEXT = "trusted-session-v1";
const POW_CONTEXT = "pow-challenge-v1";
const POW_DIFFICULTY = 16;
const POW_TTL_MS = 2 * 60_000;

type TrustedSession = { sid: string; exp: number };

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

async function sessionKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]
  );
}

async function issueTrustedSession(secret: string): Promise<{ value: string; session: TrustedSession }> {
  const now = Date.now();
  const nextUtcDay = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate() + 1);
  const session: TrustedSession = { sid: crypto.randomUUID(), exp: Math.min(now + 86_400_000, nextUtcDay) };
  const payload = base64Url(new TextEncoder().encode(JSON.stringify(session)));
  const message = new TextEncoder().encode(`${SESSION_CONTEXT}.${payload}`);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await sessionKey(secret), message));
  return { value: `${payload}.${base64Url(signature)}`, session };
}

async function verifyTrustedSession(request: Request, secret?: string): Promise<TrustedSession | null> {
  if (!secret) return null;
  const raw = request.headers.get("Cookie")?.split(";").map((v) => v.trim())
    .find((v) => v.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
  if (!raw) return null;
  const [payload, signature, extra] = raw.split(".");
  if (!payload || !signature || extra) return null;
  try {
    const valid = await crypto.subtle.verify(
      "HMAC", await sessionKey(secret), fromBase64Url(signature),
      new TextEncoder().encode(`${SESSION_CONTEXT}.${payload}`)
    );
    if (!valid) return null;
    const parsed = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as TrustedSession;
    if (!parsed.sid || !Number.isFinite(parsed.exp) || parsed.exp <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function sessionLimitKey(sessionId: string): string {
  const today = new Date().toISOString().slice(0, 10);
  return `session-limit:${sessionId}:${today}`;
}

async function getCount(kv: KVNamespace, key: string): Promise<number> {
  const raw = await kv.get(key);
  return raw ? parseInt(raw, 10) || 0 : 0;
}

async function checkSessionLimit(kv: KVNamespace, sessionId: string): Promise<{ allowed: boolean; remaining: number }> {
  const count = await getCount(kv, sessionLimitKey(sessionId));
  return { allowed: count < DAILY_LIMIT, remaining: Math.max(0, DAILY_LIMIT - count) };
}

async function incrementSessionLimit(kv: KVNamespace, sessionId: string): Promise<number> {
  const key = sessionLimitKey(sessionId);
  const next = await getCount(kv, key) + 1;
  await kv.put(key, String(next), { expirationTtl: 86400 });
  return Math.max(0, DAILY_LIMIT - next);
}

type PowPayload = { nonce: string; exp: number; ipTag: string };

async function hmacValue(secret: string, context: string, payload: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.sign(
    "HMAC", await sessionKey(secret), new TextEncoder().encode(`${context}.${payload}`)
  ));
  return base64Url(bytes);
}

async function ipTag(secret: string, ip: string): Promise<string> {
  return (await hmacValue(secret, "pow-ip-v1", ip)).slice(0, 16);
}

async function issuePowChallenge(request: Request, env: Env): Promise<Response> {
  if (!env.TURNSTILE_SECRET) return jsonResponse({ error: "verification_unavailable" }, 503);
  const payload: PowPayload = {
    nonce: crypto.randomUUID(),
    exp: Date.now() + POW_TTL_MS,
    ipTag: await ipTag(env.TURNSTILE_SECRET, getClientIP(request)),
  };
  const encoded = base64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = await hmacValue(env.TURNSTILE_SECRET, POW_CONTEXT, encoded);
  return jsonResponse({ challenge: `${encoded}.${signature}`, difficulty: POW_DIFFICULTY }, 200);
}

function hasLeadingZeroBits(bytes: Uint8Array, bits: number): boolean {
  const full = Math.floor(bits / 8);
  for (let i = 0; i < full; i++) if (bytes[i] !== 0) return false;
  const remainder = bits % 8;
  return remainder === 0 || (bytes[full] & (0xff << (8 - remainder))) === 0;
}

async function verifyPow(
  request: Request, env: Env, challenge: string, counter: number
): Promise<boolean> {
  if (!env.TURNSTILE_SECRET || !Number.isSafeInteger(counter) || counter < 0 || counter > 4_194_304) return false;
  const [encoded, signature, extra] = challenge.split(".");
  if (!encoded || !signature || extra) return false;
  const expected = await hmacValue(env.TURNSTILE_SECRET, POW_CONTEXT, encoded);
  if (expected.length !== signature.length) return false;
  let different = 0;
  for (let i = 0; i < expected.length; i++) different |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  if (different !== 0) return false;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(encoded))) as PowPayload;
    if (!payload.nonce || payload.exp < Date.now() || payload.exp > Date.now() + POW_TTL_MS + 5_000) return false;
    if (payload.ipTag !== await ipTag(env.TURNSTILE_SECRET, getClientIP(request))) return false;
    const replayKey = `pow-used:${payload.nonce}`;
    if (await env.RATE_LIMIT.get(replayKey)) return false;
    const digest = new Uint8Array(await crypto.subtle.digest(
      "SHA-256", new TextEncoder().encode(`${challenge}:${counter}`)
    ));
    if (!hasLeadingZeroBits(digest, POW_DIFFICULTY)) return false;
    await env.RATE_LIMIT.put(replayKey, "1", { expirationTtl: 180 });
    return true;
  } catch {
    return false;
  }
}

async function handleSessionBootstrap(request: Request, env: Env): Promise<Response> {
  let body: { turnstileToken?: string; powChallenge?: string; powCounter?: number };
  try { body = await request.json() as typeof body; }
  catch { return jsonResponse({ error: "invalid_input", message: "无效的验证请求" }, 400); }
  const ip = getClientIP(request);
  const turnstileOk = !!body.turnstileToken && await verifyTurnstile(body.turnstileToken, env, ip);
  const powOk = !!body.powChallenge && await verifyPow(request, env, body.powChallenge, Number(body.powCounter));
  if ((!turnstileOk && !powOk) || !env.TURNSTILE_SECRET) {
    return jsonResponse({ error: "verification_failed", message: "安全验证未通过，请重试" }, 403);
  }
  const { value, session } = await issueTrustedSession(env.TURNSTILE_SECRET);
  const maxAge = Math.max(1, Math.floor((session.exp - Date.now()) / 1000));
  return new Response(JSON.stringify({ ok: true, expiresAt: session.exp }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Set-Cookie": `${SESSION_COOKIE}=${value}; Max-Age=${maxAge}; Path=/api; HttpOnly; Secure; SameSite=Strict`,
      ...CORS_HEADERS,
    },
  });
}

// --- Rate limiting (check only, no increment) ---

async function checkBurst(
  kv: KVNamespace,
  ip: string
): Promise<{ allowed: boolean; retryAfter?: number }> {
  const key = `burst:${ip}:${Math.floor(Date.now() / (BURST_WINDOW_SECONDS * 1000))}`;
  const raw = await kv.get(key);
  const count = raw ? parseInt(raw, 10) : 0;
  if (count >= BURST_LIMIT) {
    return { allowed: false, retryAfter: BURST_WINDOW_SECONDS };
  }
  try {
    await kv.put(key, String(count + 1), { expirationTtl: BURST_WINDOW_SECONDS * 2 });
  } catch (e) {
    console.warn('[burst] KV put failed (quota?), allowing through:', (e as Error)?.message);
  }
  return { allowed: true };
}

function isAllowedOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin") || "";
  if (!origin) return true;
  return ALLOWED_ORIGINS.has(origin);
}

async function verifyTurnstile(token: string, env: Env, ip: string): Promise<boolean> {
  if (!env.TURNSTILE_SECRET) return true;
  if (!token) return false;
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        secret: env.TURNSTILE_SECRET,
        response: token,
        remoteip: ip,
      }),
    });
    const data = (await res.json()) as { success?: boolean };
    return !!data.success;
  } catch {
    return false;
  }
}

async function checkRateLimit(
  kv: KVNamespace,
  ip: string
): Promise<{ allowed: boolean; remaining: number }> {
  const key = getTodayKey(ip);
  const current = await kv.get(key);
  const count = current ? parseInt(current, 10) : 0;

  if (count >= DAILY_LIMIT) {
    return { allowed: false, remaining: 0 };
  }

  return { allowed: true, remaining: DAILY_LIMIT - count };
}

async function incrementRateLimit(
  kv: KVNamespace,
  ip: string
): Promise<number> {
  const key = getTodayKey(ip);
  const current = await kv.get(key);
  const count = current ? parseInt(current, 10) : 0;
  const newCount = count + 1;
  try {
    await kv.put(key, newCount.toString(), { expirationTtl: 86400 });
  } catch (e) {
    console.warn('[ratelimit] KV put failed (quota?), allowing through:', (e as Error)?.message);
  }
  return DAILY_LIMIT - newCount;
}

async function getRemainingQuota(
  kv: KVNamespace,
  ip: string
): Promise<number> {
  const key = getTodayKey(ip);
  const current = await kv.get(key);
  const count = current ? parseInt(current, 10) : 0;
  return Math.max(0, DAILY_LIMIT - count);
}

// --- Prompt synthesis ---

function assemblePrompt(v: PromptVariant): string {
  const styleLine = STYLE_MAP[v.styleWord] || STYLE_MAP.toylike;
  return `A macOS Sonoma app icon shaped exactly as a rounded square (squircle) with continuous curvature corners at approximately 22% of the icon width, no sharp edges, perfectly smooth transitions — a single unified shape, no floating objects, no circular frames, no irregular silhouettes. Centered on white canvas with padding, occupying about 80% of the canvas. Flat front face, slight edge thickness, soft drop shadow beneath. The squircle itself IS ${v.subject}. ${v.visualDetails}. ${v.contrastColors}. ${styleLine} The shape must strictly follow macOS app icon conventions — one solid rounded square. No text, no letters, no watermark.`;
}

async function synthesizePrompts(
  description: string,
  apiKey: string,
  gatewayUrl: string,
  model: string = PROMPT_MODEL
): Promise<[string, string]> {
  const requestBody: PromptChatRequest = {
    model,
    temperature: 0.8,
    // SPEC-394: thinking OFF — with thinking enabled, heavy prompts on reasoning models
    // (e.g. qwen3.8-max) exceed the CF edge ~100s budget → 524 before the answer lands.
    // Same precedent as the design project's planner. Do not re-enable without a latency budget.
    enable_thinking: false,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: description },
    ],
  };

  // Retry loop for prompt API (handles 429 rate limit)
  let response: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    response = await fetch(`${gatewayUrl}${CHAT_PATH}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        // SPEC-285 迁移#1：标注 usecase，网关自动发现 + 允许 dashboard 热切（不设 override 时仍用 body.model）
        "x-llm-usecase": "prompt-gen",
      },
      body: JSON.stringify(requestBody),
    });

    if (response.status === 429 && attempt < 2) {
      const delay = Math.min(5000 * Math.pow(2, attempt), 20000);
      await new Promise((resolve) => setTimeout(resolve, delay));
      continue;
    }
    break;
  }

  if (!response || !response.ok) {
    const errorText = response ? await response.text() : "No response";
    throw new Error(`Prompt API error (${response?.status}): ${errorText}`);
  }

  const data = (await response.json()) as PromptChatResponse;
  const content = data.choices?.[0]?.message?.content;

  if (!content) {
    throw new Error("Prompt API returned empty content");
  }

  let parsed: PromptResponse;
  try {
    let cleaned = content.trim();
    if (cleaned.startsWith("```")) {
      cleaned = cleaned
        .replace(/^```(?:json)?\s*\n?/, "")
        .replace(/\n?```\s*$/, "");
    }
    parsed = JSON.parse(cleaned) as PromptResponse;
  } catch {
    throw new Error(`Failed to parse prompt response as JSON: ${content}`);
  }

  const validStyleWords: StyleWord[] = ['toylike', 'refined', 'modern', 'minimal', 'playful'];
  for (const key of ["variant_a", "variant_b"] as const) {
    const v = parsed[key];
    if (
      !v?.subject ||
      !v?.visualDetails ||
      !v?.contrastColors ||
      !v?.moodWord ||
      !v?.styleWord
    ) {
      throw new Error(
        `Prompt response missing required fields in ${key}: ${JSON.stringify(v)}`
      );
    }
    if (!validStyleWords.includes(v.styleWord)) {
      v.styleWord = 'toylike';
    }
  }

  // T-121: critique 阶段。仅检测 drift 并修复反例，不动正例。
  // 失败静默回退 (parsed 保持不变)，不拖住主流程。
  const reviewed = await critiqueAndFix(description, parsed, apiKey, gatewayUrl).catch(
    () => parsed,
  );

  return [assemblePrompt(reviewed.variant_a), assemblePrompt(reviewed.variant_b)];
}

// T-121: 只反例的 critique。返回原 parsed (verdict=ok) 或 fixed (verdict=fix)。
// 失败/超时/解析错误都抛错，caller .catch 静默回退。
async function critiqueAndFix(
  description: string,
  parsed: PromptResponse,
  apiKey: string,
  gatewayUrl: string,
): Promise<PromptResponse> {
  const requestBody: PromptChatRequest = {
    model: CRITIQUE_MODEL,
    temperature: 0.2,
    enable_thinking: false, // SPEC-394: same CF-edge 100s budget as synthesizePrompts — keep off
    messages: [
      { role: "system", content: SYSTEM_PROMPT_CRITIQUE },
      {
        role: "user",
        content: `User description:\n${description}\n\nVariants:\n${JSON.stringify(parsed)}`,
      },
    ],
  };

  const response = await fetch(`${gatewayUrl}${CHAT_PATH}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      // SPEC-285 迁移#1：critique 场景 usecase
      "x-llm-usecase": "critique",
    },
    body: JSON.stringify(requestBody),
  });
  if (!response.ok) {
    // SPEC-160: 401 → 配置问题，不重试
    if (response.status === 401) {
      const errBody = await response.text();
      console.error(`[llm-gateway] unauthorized on critique: ${errBody}`);
      throw new Error(`LLM gateway unauthorized: ${errBody}`);
    }
    throw new Error(`critique API error (${response.status})`);
  }
  const data = (await response.json()) as PromptChatResponse;
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error("critique empty content");

  let cleaned = content.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned
      .replace(/^```(?:json)?\s*\n?/, "")
      .replace(/\n?```\s*$/, "");
  }
  // 容忍模型多吐一句序言：提取第一个 {…}
  const m = cleaned.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("critique returned no JSON object");
  const verdict = JSON.parse(m[0]) as {
    verdict: "ok" | "fix";
    fixed?: PromptResponse;
  };

  if (verdict.verdict !== "fix" || !verdict.fixed) return parsed;

  // 验证 fixed 结构完整 + style 合法，否则退原版。
  const validStyleWords: StyleWord[] = [
    'toylike', 'refined', 'modern', 'minimal', 'playful',
  ];
  for (const key of ["variant_a", "variant_b"] as const) {
    const v = verdict.fixed[key];
    if (
      !v?.subject ||
      !v?.visualDetails ||
      !v?.contrastColors ||
      !v?.moodWord ||
      !v?.styleWord
    ) {
      return parsed;
    }
    if (!validStyleWords.includes(v.styleWord)) {
      v.styleWord = 'toylike';
    }
  }
  return verdict.fixed;
}

// --- Image generation ---

async function generateIcon(
  prompt: string,
  apiKey: string,
  gatewayUrl: string,
  maxRetries: number = 5
): Promise<string> {
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const response = await fetch(`${gatewayUrl}${IMAGE_PATH}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        // SPEC-285 迁移#1：icon 生成场景 usecase
        "x-llm-usecase": "icon-image",
      },
      body: JSON.stringify({
        model: DASHSCOPE_MODEL,
        input: {
          messages: [
            {
              role: "user",
              content: [{ text: prompt }],
            },
          ],
        },
        parameters: {
          size: "1024*1024",
          n: 1,
          seed: Math.floor(Math.random() * 2147483647),
          prompt_extend: false,
          watermark: false,
        },
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      // SPEC-160: 401 → 配置问题，不重试
      if (response.status === 401) {
        console.error(`[llm-gateway] unauthorized on image: ${errorText}`);
        throw new Error(`LLM gateway unauthorized: ${errorText}`);
      }
      // 429 / 502 / 503 → 重试
      if ((response.status === 429 || response.status === 502 || response.status === 503) && attempt < maxRetries - 1) {
        const delay = Math.min(5000 * Math.pow(2, attempt), 30000);
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      throw new Error(`LLM gateway image error (${response.status}): ${errorText}`);
    }

    const data = (await response.json()) as {
      output?: {
        choices?: Array<{
          message?: {
            content?: Array<{ image?: string }>;
          };
        }>;
      };
      code?: string;
      message?: string;
    };

    if (data.code) {
      if (data.code === "Throttling.RateQuota" && attempt < maxRetries - 1) {
        const delay = Math.min(5000 * Math.pow(2, attempt), 30000);
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      throw new Error(`Dashscope API error: ${data.code} - ${data.message}`);
    }

    const image = data.output?.choices?.[0]?.message?.content?.[0]?.image;
    if (!image) {
      throw new Error(`Dashscope returned no image: ${JSON.stringify(data)}`);
    }

    return image;
  }

  throw new Error("[throttled] Dashscope image generation failed after retries");
}

// --- Background removal ---

async function removeBackground(imageUrl: string, apiKey: string, gatewayUrl: string): Promise<string> {
  // T-121 / issue #10: native multimodal-generation endpoint.
  // 原本调 /compatible-mode/v1/chat/completions (OpenAI 兼容层)——wan2.7-image-pro
  // image-edit 能力在该层未暴露，造成 0/6 成功（离线测 10/16）。改调
  // native endpoint后，离线测 8/10 成功。 body schema 跟随 generateIcon 一致。
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(`${gatewayUrl}${IMAGE_PATH}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          // SPEC-285 迁移#1：抠图去背景场景 usecase
          "x-llm-usecase": "remove-bg",
        },
        body: JSON.stringify({
          model: "wan2.7-image-pro",
          input: {
            messages: [
              {
                role: "user",
                content: [
                  { image: imageUrl },
                  {
                    text: "Cut out the rounded square icon from the white background. The area outside the icon should be completely transparent (alpha=0). Do not replace the background with any pattern.",
                  },
                ],
              },
            ],
          },
        }),
      });

      if (!response.ok) {
        // SPEC-160: 401 → 配置问题，不重试；其他交给外层 catch 重试
        if (response.status === 401) {
          const errBody = await response.text();
          console.error(`[llm-gateway] unauthorized on removeBackground: ${errBody}`);
          throw new Error(`LLM gateway unauthorized: ${errBody}`);
        }
        throw new Error(`removeBackground HTTP ${response.status}`);
      }

      // native endpoint: {output:{choices:[{message:{content:[{image:url}]}}]}}
      const data = (await response.json()) as {
        output?: {
          choices?: Array<{
            message?: {
              content?: Array<{ image?: string; text?: string }>;
            };
          }>;
        };
        code?: string;
        message?: string;
      };

      if (data.code) {
        throw new Error(`removeBackground API error: ${data.code} - ${data.message}`);
      }
      const content = data.output?.choices?.[0]?.message?.content;
      if (!content) throw new Error("No content in removeBackground response");
      const imageItem = content.find((item) => item.image);
      if (!imageItem?.image) throw new Error("No image in removeBackground response");
      return imageItem.image;
    } catch (e) {
      if (attempt >= 2) throw e;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
  throw new Error("removeBackground failed after retries");
}

// --- Durable Object: GenerationQueue ---

export class GenerationQueue {
  private state: DurableObjectState;
  private queue: QueueTask[] = [];
  private sseClients: Map<string, SSEWriter[]> = new Map();
  private completedTasks: Map<string, QueueTask> = new Map();
  private processing = false;
  private env: Env;
  private lastDashscopeFinishedAt = 0;
  private static readonly DASHSCOPE_COOLDOWN_MS = 3000;

  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/enqueue" && request.method === "POST") {
      // Pause guard (2026-12-13): upstream LLM API suspended; site stays online.
      // To restore: remove the guard return below.
      return jsonResponse({ error: "service_paused", message: "AI 功能暂停中（上游模型服务维护）" }, 503);
      return this.handleEnqueue(request);
    }

    if (path === "/stream" && request.method === "GET") {
      return this.handleStream(request);
    }

    if (path === "/status" && request.method === "GET") {
      return this.handleStatus(request);
    }

    if (path === "/test-quota" && request.method === "GET") {
      return this.handleTestQuota();
    }

    return new Response("Not Found", { status: 404 });
  }

  private async handleEnqueue(request: Request): Promise<Response> {
    const body = (await request.json()) as {
      taskId: string;
      description: string;
      ip: string;
      sessionId?: string;
      isTestMode: boolean;
      promptModel: string;
    };

    // Clean up timed-out tasks
    this.cleanupTimedOut();

    // Check queue capacity
    if (this.queue.length >= MAX_QUEUE_SIZE) {
      return jsonResponse(
        {
          error: "queue_full",
          message: "当前使用人数较多，请 30 秒后再试",
          retryAfter: 30,
        },
        503
      );
    }

    let testRemaining: number | undefined;
    if (body.isTestMode) {
      const budget = await this.reserveTestImages(TEST_IMAGES_PER_TASK);
      if (!budget.allowed) {
        return jsonResponse(
          {
            error: "test_daily_limit",
            message: `测试模式每天最多生成 ${TEST_DAILY_IMAGE_LIMIT} 张图片，请明天再试`,
            remaining: budget.remaining,
            total: TEST_DAILY_IMAGE_LIMIT,
          },
          429
        );
      }
      testRemaining = budget.remaining;
    }

    const task: QueueTask = {
      taskId: body.taskId,
      description: body.description,
      ip: body.ip,
      sessionId: body.sessionId,
      isTestMode: body.isTestMode,
      testRemaining,
      promptModel: body.promptModel || PROMPT_MODEL,
      status: "queued",
      icons: [],
      createdAt: Date.now(),
    };

    this.queue.push(task);
    const position = this.queue.length;

    // Start processing if not already
    if (!this.processing) {
      this.processQueue();
    }

    return jsonResponse({ taskId: task.taskId, position }, 202);
  }

  private testBudgetKey(now = new Date()): string {
    return `test-images:${now.toISOString().slice(0, 10)}`;
  }

  /** Reserve before enqueue so concurrent test requests cannot exceed spend. */
  private async reserveTestImages(count: number): Promise<{ allowed: boolean; remaining: number }> {
    const key = this.testBudgetKey();
    return this.state.storage.transaction(async (tx) => {
      const used = (await tx.get<number>(key)) ?? 0;
      if (used + count > TEST_DAILY_IMAGE_LIMIT) {
        return { allowed: false, remaining: Math.max(0, TEST_DAILY_IMAGE_LIMIT - used) };
      }
      const next = used + count;
      await tx.put(key, next);
      return { allowed: true, remaining: TEST_DAILY_IMAGE_LIMIT - next };
    });
  }

  private async handleTestQuota(): Promise<Response> {
    const used = (await this.state.storage.get<number>(this.testBudgetKey())) ?? 0;
    return jsonResponse({
      remaining: Math.max(0, TEST_DAILY_IMAGE_LIMIT - used),
      total: TEST_DAILY_IMAGE_LIMIT,
    });
  }

  private handleStream(request: Request): Response {
    const url = new URL(request.url);
    const taskId = url.searchParams.get("taskId");

    if (!taskId) {
      return jsonResponse({ error: "missing_taskId", message: "缺少 taskId 参数" }, 400);
    }

    // Check if task exists in queue or completed holding area
    const task = this.queue.find((t) => t.taskId === taskId) || this.completedTasks.get(taskId) || null;

    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writer = writable.getWriter();
    const encoder = new TextEncoder();

    const sseWriter: SSEWriter = { writer, taskId };

    // Register the SSE client
    if (!this.sseClients.has(taskId)) {
      this.sseClients.set(taskId, []);
    }
    this.sseClients.get(taskId)!.push(sseWriter);

    // Send current state immediately if task exists
    if (task) {
      const sendCurrentState = async () => {
        try {
          if (task.status === "queued") {
            const position = this.queue.findIndex((t) => t.taskId === taskId) + 1;
            await writer.write(
              encoder.encode(`event: queued\ndata: ${JSON.stringify({ position })}\n\n`)
            );
          } else if (task.status === "generating") {
            await writer.write(
              encoder.encode(
                `event: generating\ndata: ${JSON.stringify({ index: task.currentIconIndex ?? 0, total: 2 })}\n\n`
              )
            );
            // Send any already-completed icons
            for (const icon of task.icons) {
              await writer.write(
                encoder.encode(
                  `event: icon_ready\ndata: ${JSON.stringify({ url: icon.url, index: icon.index })}\n\n`
                )
              );
            }
          } else if (task.status === "complete") {
            // Send all icons and complete
            for (const icon of task.icons) {
              await writer.write(
                encoder.encode(
                  `event: icon_ready\ndata: ${JSON.stringify({ url: icon.url, index: icon.index })}\n\n`
                )
              );
            }
            await writer.write(
              encoder.encode(
                `event: complete\ndata: ${JSON.stringify({ icons: task.icons, remaining: task.remaining })}\n\n`
              )
            );
            await writer.close();
            this.removeSseClient(taskId, sseWriter);
          } else if (task.status === "error") {
            await writer.write(
              encoder.encode(
                `event: error\ndata: ${JSON.stringify({ message: task.errorMessage })}\n\n`
              )
            );
            await writer.close();
            this.removeSseClient(taskId, sseWriter);
          }
        } catch {
          // Client disconnected
          this.removeSseClient(taskId, sseWriter);
        }
      };
      sendCurrentState();
    } else {
      // Task not found — might have already been cleaned up
      const sendNotFound = async () => {
        try {
          await writer.write(
            encoder.encode(
              `event: error\ndata: ${JSON.stringify({ message: "任务不存在或已过期" })}\n\n`
            )
          );
          await writer.close();
        } catch {
          // ignore
        }
      };
      sendNotFound();
      this.removeSseClient(taskId, sseWriter);
    }

    return new Response(readable, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        ...CORS_HEADERS,
      },
    });
  }

  private handleStatus(request: Request): Response {
    const url = new URL(request.url);
    const taskId = url.searchParams.get("taskId");

    if (!taskId) {
      return jsonResponse({ error: "missing_taskId", message: "缺少 taskId 参数" }, 400);
    }

    const task = this.queue.find((t) => t.taskId === taskId) || this.completedTasks.get(taskId) || null;
    if (!task) {
      return jsonResponse({ error: "not_found", message: "任务不存在或已过期" }, 404);
    }

    const position = this.queue.findIndex((t) => t.taskId === taskId) + 1;
    return jsonResponse({
      taskId: task.taskId,
      status: task.status,
      position,
      icons: task.icons,
      remaining: task.remaining,
    });
  }

  private async processQueue(): Promise<void> {
    if (this.processing) return;
    this.processing = true;

    while (this.queue.length > 0) {
      const task = this.queue[0];

      // Skip if already completed/errored (shouldn't happen, but safety)
      if (task.status === "complete" || task.status === "error") {
        this.queue.shift();
        continue;
      }

      // Notify all queued tasks of their position
      this.broadcastQueuePositions();

      try {
        // Mark as generating
        task.status = "generating";
        task.currentIconIndex = 0;
        this.sendToTask(task.taskId, "generating", { index: 0, total: 2 });

        // Step 1: Synthesize prompts
        const [promptA, promptB] = await synthesizePrompts(
          task.description,
          this.env.LLM_SERVICE_TOKEN,
          this.env.LLM_GATEWAY_URL,
          task.promptModel
        );

        // Step 2: Generate icons (1 per prompt, 2 total)
        await this.waitForCooldown();

        const urlA = await generateIcon(promptA, this.env.LLM_SERVICE_TOKEN, this.env.LLM_GATEWAY_URL);
        let finalA = urlA;
        try {
          finalA = await removeBackground(urlA, this.env.LLM_SERVICE_TOKEN, this.env.LLM_GATEWAY_URL);
        } catch (e) {
          console.warn(`removeBackground failed for index 0, using original:`, e);
        }
        task.icons.push({ url: finalA, index: 0 });
        this.sendToTask(task.taskId, "icon_ready", { url: finalA, index: 0 });

        // cooldown
        this.lastDashscopeFinishedAt = Date.now();
        await this.waitForCooldown();

        const urlB = await generateIcon(promptB, this.env.LLM_SERVICE_TOKEN, this.env.LLM_GATEWAY_URL);
        let finalB = urlB;
        try {
          finalB = await removeBackground(urlB, this.env.LLM_SERVICE_TOKEN, this.env.LLM_GATEWAY_URL);
        } catch (e) {
          console.warn(`removeBackground failed for index 1, using original:`, e);
        }
        task.icons.push({ url: finalB, index: 1 });
        this.sendToTask(task.taskId, "icon_ready", { url: finalB, index: 1 });

        // Step 4: Increment rate limit (deferred billing)
        const remaining = task.isTestMode
          ? (task.testRemaining ?? 0)
          : Math.min(
              await incrementRateLimit(this.env.RATE_LIMIT, task.ip),
              task.sessionId ? await incrementSessionLimit(this.env.RATE_LIMIT, task.sessionId) : 0,
            );
        task.remaining = remaining;

        // Complete
        task.status = "complete";
        this.sendToTask(task.taskId, "complete", {
          icons: task.icons,
          remaining,
        });
      } catch (error) {
        console.error("Generation failed:", error);
        const errMsg = error instanceof Error ? error.message : String(error);
        const isThrottled =
          errMsg.includes("Throttling") ||
          errMsg.includes("429") ||
          errMsg.includes("[throttled]");

        task.status = "error";
        task.errorMessage = isThrottled
          ? "服务器繁忙，请等待 30 秒后重试"
          : "生成失败，请稍后重试";
        this.sendToTask(task.taskId, "error", { message: task.errorMessage });
      }

      // Keep completed/errored task in queue briefly for SSE reconnection
      // Move to a "done" holding area, clean up after 30s
      this.queue.shift();
      this.completedTasks.set(task.taskId, task);
      setTimeout(() => {
        this.completedTasks.delete(task.taskId);
        this.closeSseClients(task.taskId);
      }, 300000); // 5 minutes — allows mobile Safari to reconnect after lock screen
    }

    this.processing = false;
  }

  private async waitForCooldown(): Promise<void> {
    if (this.lastDashscopeFinishedAt === 0) return;
    const elapsed = Date.now() - this.lastDashscopeFinishedAt;
    const remaining = GenerationQueue.DASHSCOPE_COOLDOWN_MS - elapsed;
    if (remaining > 0) {
      await new Promise((resolve) => setTimeout(resolve, remaining));
    }
  }

  private broadcastQueuePositions(): void {
    for (let i = 0; i < this.queue.length; i++) {
      const task = this.queue[i];
      if (task.status === "queued") {
        this.sendToTask(task.taskId, "queued", { position: i + 1 });
      }
    }
  }

  private sendToTask(taskId: string, event: string, data: Record<string, unknown>): void {
    const clients = this.sseClients.get(taskId);
    if (!clients || clients.length === 0) return;

    const encoder = new TextEncoder();
    const message = encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

    const toRemove: SSEWriter[] = [];
    for (const client of clients) {
      try {
        client.writer.write(message);
      } catch {
        toRemove.push(client);
      }
    }

    // Clean up disconnected clients
    for (const client of toRemove) {
      this.removeSseClient(taskId, client);
    }
  }

  private closeSseClients(taskId: string): void {
    const clients = this.sseClients.get(taskId);
    if (!clients) return;

    for (const client of clients) {
      try {
        client.writer.close();
      } catch {
        // already closed
      }
    }
    this.sseClients.delete(taskId);
  }

  private removeSseClient(taskId: string, client: SSEWriter): void {
    const clients = this.sseClients.get(taskId);
    if (!clients) return;

    const idx = clients.indexOf(client);
    if (idx !== -1) {
      clients.splice(idx, 1);
    }
    if (clients.length === 0) {
      this.sseClients.delete(taskId);
    }
  }

  private cleanupTimedOut(): void {
    const now = Date.now();
    this.queue = this.queue.filter((task) => {
      if (now - task.createdAt > TASK_TIMEOUT_MS) {
        this.sendToTask(task.taskId, "error", {
          message: "任务超时，请重新提交",
        });
        this.closeSseClients(task.taskId);
        return false;
      }
      return true;
    });
  }
}

// --- Request handlers ---

function generateTaskId(): string {
  return `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

async function handleGenerate(
  request: Request,
  env: Env
): Promise<Response> {
  let body: { description?: string; turnstileToken?: string };
  try {
    body = (await request.json()) as { description?: string; turnstileToken?: string };
  } catch {
    return jsonResponse(
      { error: "invalid_input", message: "请提供有效的 JSON 请求体" },
      400
    );
  }

  const description = body.description?.trim();
  if (!description || description.length < 2 || description.length > 200) {
    return jsonResponse(
      { error: "invalid_input", message: "请输入 app 描述（2-200 字）" },
      400
    );
  }

  const ip = getClientIP(request);
  const url = new URL(request.url);
  const isTestMode = url.searchParams.has("test");
  const promptModel = PROMPT_MODEL;

  let trustedSession: TrustedSession | null = null;
  // Test mode keeps its separately capped test quota. Production generation
  // requires a server-signed anonymous session, established once via Turnstile.
  if (!isTestMode) {
    trustedSession = await verifyTrustedSession(request, env.TURNSTILE_SECRET);
    if (!trustedSession) {
      return jsonResponse(
        { error: "verification_required", message: "需要完成一次安全验证" },
        401
      );
    }
    const burst = await checkBurst(env.RATE_LIMIT, ip);
    if (!burst.allowed) {
      return jsonResponse(
        { error: "rate_limited_burst", message: `请求太快，请 ${burst.retryAfter}s 后再试` },
        429
      );
    }
  }

  // Check rate limit before queuing
  if (!isTestMode) {
    const { allowed } = await checkRateLimit(env.RATE_LIMIT, ip);
    if (!allowed) {
      return jsonResponse(
        {
          error: "rate_limited",
          message: "内测中，每日限额已用完，请明天再来 🙂",
        },
        429
      );
    }
  }

  if (!isTestMode && trustedSession) {
    const sessionQuota = await checkSessionLimit(env.RATE_LIMIT, trustedSession.sid);
    if (!sessionQuota.allowed) {
      return jsonResponse(
        { error: "rate_limited", message: "内测中，每日限额已用完，请明天再来 🙂" },
        429
      );
    }
  }

  // Forward to Durable Object
  const taskId = generateTaskId();
  const doId = env.GENERATION_QUEUE.idFromName("singleton");
  const doStub = env.GENERATION_QUEUE.get(doId);

  let doResponse: Response;
  try {
    doResponse = await doStub.fetch(
      new Request("https://do/enqueue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId, description, ip, sessionId: trustedSession?.sid, isTestMode, promptModel }),
      })
    );
  } catch (e) {
    console.error("DO enqueue failed:", (e as Error)?.message);
    return new Response(JSON.stringify({ error: "service_unavailable", message: "生成服务暂时不可用，请稍后重试" }), {
      status: 503,
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }

  // Forward the DO response (either 202 with taskId/position, or 503 queue_full)
  const responseBody = await doResponse.text();
  return new Response(responseBody, {
    status: doResponse.status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}

async function handleStream(
  request: Request,
  env: Env
): Promise<Response> {
  const url = new URL(request.url);
  const taskId = url.searchParams.get("taskId");

  if (!taskId) {
    return jsonResponse(
      { error: "missing_taskId", message: "缺少 taskId 参数" },
      400
    );
  }

  const doId = env.GENERATION_QUEUE.idFromName("singleton");
  const doStub = env.GENERATION_QUEUE.get(doId);

  const doResponse = await doStub.fetch(
    new Request(`https://do/stream?taskId=${encodeURIComponent(taskId)}`, {
      method: "GET",
    })
  );

  // Return SSE response with CORS headers
  return new Response(doResponse.body, {
    status: doResponse.status,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      ...CORS_HEADERS,
    },
  });
}

async function handleQuota(
  request: Request,
  env: Env
): Promise<Response> {
  const url = new URL(request.url);
  const isTestMode = url.searchParams.has("test");

  if (isTestMode) {
    const doId = env.GENERATION_QUEUE.idFromName("singleton");
    return env.GENERATION_QUEUE.get(doId).fetch("https://do/test-quota");
  }

  const ip = getClientIP(request);
  const remaining = await getRemainingQuota(env.RATE_LIMIT, ip);
  return new Response(JSON.stringify({ remaining, total: DAILY_LIMIT }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}

// --- Main Worker ---

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // Pause guard (2026-12-13): public /enqueue entry returns 503 while the
    // upstream LLM API is suspended. Non-LLM routes are untouched.
    if (path === "/enqueue" && request.method === "POST") {
      return jsonResponse({ error: "service_paused", message: "AI 功能暂停中（上游模型服务维护）" }, 503);
    }

    if (path === "/api/pow-challenge" && request.method === "POST") {
      if (!isAllowedOrigin(request)) return jsonResponse({ error: "forbidden" }, 403);
      return issuePowChallenge(request, env);
    }

    if (path === "/api/session" && request.method === "POST") {
      if (!isAllowedOrigin(request)) {
        return jsonResponse({ error: "forbidden", message: "origin not allowed" }, 403);
      }
      return handleSessionBootstrap(request, env);
    }

    if (path === "/api/generate" && request.method === "POST") {
      if (!isAllowedOrigin(request)) {
        return new Response(
          JSON.stringify({ error: "forbidden", message: "origin not allowed" }),
          { status: 403, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
        );
      }
      return handleGenerate(request, env);
    }

    if (path === "/api/generate/stream" && request.method === "GET") {
      return handleStream(request, env);
    }

    if (path === "/api/quota" && request.method === "GET") {
      return handleQuota(request, env);
    }

    return new Response("Not Found", {
      status: 404,
      headers: CORS_HEADERS,
    });
  },
};
