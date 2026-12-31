const ALLOWED_ORIGINS = new Set([
  "https://pbertaco.github.io",
  "http://localhost:8000",
  "http://127.0.0.1:8000",
]);

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : "https://pbertaco.github.io",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}

function json(request, body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(request) },
  });
}

function normalizeNumber(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 10 || digits.length === 11) {
    digits = "55" + digits;
  }
  return digits;
}

function parseKey(key) {
  const parts = String(key || "").trim().split("-");
  if (parts.length !== 2 || !/^\d{13}$/.test(parts[0])) {
    return null;
  }
  let phoneDigits = "";
  try {
    phoneDigits = atob(parts[1].split("").reverse().join(""));
  } catch {
    return null;
  }
  if (!/^\d{12,13}$/.test(phoneDigits)) {
    return null;
  }
  return { timestamp: parts[0], phoneDigits };
}

async function loadPeople(env) {
  const raw = await env.PEOPLE.get("people");
  const people = raw ? JSON.parse(raw) : [];
  return Array.isArray(people) ? people : [];
}

function cleanText(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function cleanGames(value) {
  if (!Array.isArray(value)) {
    return null;
  }
  const games = [];
  for (const item of value.slice(0, 50)) {
    const game = cleanText(item, 60);
    if (game && !games.some((existing) => existing.toLowerCase() === game.toLowerCase())) {
      games.push(game);
    }
  }
  return games;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    if (request.method === "GET" && url.pathname === "/people") {
      return json(request, await loadPeople(env));
    }

    if (request.method === "POST" && url.pathname === "/edit") {
      let body;
      try {
        body = await request.json();
      } catch {
        return json(request, { error: "invalid_json" }, 400);
      }

      const parsed = parseKey(body.key);
      const nome = cleanText(body.nome, 60);
      const tag = cleanText(body.tag, 60);
      const jogos = cleanGames(body.jogos);
      if (!parsed || !nome || !jogos) {
        return json(request, { error: "invalid_input" }, 400);
      }

      const people = await loadPeople(env);
      const person = people.find((item) =>
        normalizeNumber(item.numero) === parsed.phoneDigits &&
        String(item.timestamp) === parsed.timestamp
      );
      if (!person) {
        return json(request, { error: "unauthorized" }, 401);
      }

      person.nome = nome;
      person.tag = tag || null;
      person.jogos = jogos;
      await env.PEOPLE.put("people", JSON.stringify(people));
      return json(request, people);
    }

    return json(request, { error: "not_found" }, 404);
  },
};
