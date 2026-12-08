/* Vercel Node.js function. GitHub Pages does not run this file.
   Named Web handlers are the Node runtime, not the Edge runtime. */
import { handleSignup } from "../lib/signup/handler.mjs";

const FAILED = "We could not save your request. Try again later.";

async function respond(request) {
  try {
    return await handleSignup(request);
  } catch {
    console.error("signup failed");
    return new Response(JSON.stringify({ ok: false, error: FAILED }), {
      status: 500,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }
}

export function POST(request) {
  return respond(request);
}

export function OPTIONS(request) {
  return respond(request);
}
