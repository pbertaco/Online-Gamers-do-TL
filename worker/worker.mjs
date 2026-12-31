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
    "Access-Control-Allow-Headers": "Content-Type, X-Access-Key",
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

function personForKey(people, key) {
  const parsed = parseKey(key);
  if (!parsed) {
    return null;
  }
  return people.find((item) =>
    normalizeNumber(item.numero) === parsed.phoneDigits &&
    String(item.timestamp) === parsed.timestamp
  ) || null;
}

function isAdmin(person) {
  return Boolean(person && person.active === true && person.admin === true);
}

function publicPeople(people, requester) {
  if (isAdmin(requester)) {
    return people;
  }
  return people.map((item) => {
    const copy = { ...item };
    delete copy.admin;
    return copy;
  });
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
      const people = await loadPeople(env);
      const requester = personForKey(people, request.headers.get("X-Access-Key"));
      return json(request, publicPeople(people, requester));
    }

    if (request.method === "GET" && url.pathname === "/admins") {
      const people = await loadPeople(env);
      const requester = personForKey(people, request.headers.get("X-Access-Key"));
      if (!requester) {
        return json(request, { error: "unauthorized" }, 401);
      }
      const admins = people
        .filter((item) => isAdmin(item))
        .map((item) => ({ nome: item.nome, numero: normalizeNumber(item.numero) }));
      return json(request, admins);
    }

    if (request.method === "POST" && url.pathname === "/register") {
      let body;
      try {
        body = await request.json();
      } catch {
        return json(request, { error: "invalid_json" }, 400);
      }

      const nome = cleanText(body.nome, 60);
      const tag = cleanText(body.tag, 60);
      const numero = normalizeNumber(body.numero);
      const timestamp = Number(body.timestamp);
      const jogos = cleanGames(body.jogos);
      if (!nome || !/^\d{12,13}$/.test(numero) || !/^\d{13}$/.test(String(body.timestamp)) || !jogos) {
        return json(request, { error: "invalid_input" }, 400);
      }

      const people = await loadPeople(env);
      const knownGames = new Set(people.flatMap((item) => Array.isArray(item.jogos) ? item.jogos.map((game) => String(game).toLowerCase()) : []));
      if (jogos.some((game) => !knownGames.has(game.toLowerCase()))) {
        return json(request, { error: "unknown_game" }, 400);
      }
      const existing = people.find((item) => normalizeNumber(item.numero) === numero);
      if (existing && existing.active === true) {
        return json(request, { error: "already_active" }, 409);
      }
      if (existing && existing.timestamp != null && String(existing.timestamp) !== String(timestamp)) {
        return json(request, { error: "already_registered" }, 409);
      }

      if (existing) {
        existing.nome = nome;
        existing.tag = tag || existing.tag || null;
        existing.timestamp = timestamp;
        existing.active = false;
        existing.admin = false;
        existing.jogos = jogos.length ? jogos : existing.jogos;
      } else {
        people.push({
          nome: nome,
          tag: tag || null,
          numero: numero,
          timestamp: timestamp,
          active: false,
          admin: false,
          jogos: jogos,
        });
      }
      await env.PEOPLE.put("people", JSON.stringify(people));
      return json(request, { ok: true, pending: true }, existing ? 200 : 201);
    }

    if (request.method === "POST" && url.pathname === "/edit") {
      let body;
      try {
        body = await request.json();
      } catch {
        return json(request, { error: "invalid_json" }, 400);
      }

      const nome = cleanText(body.nome, 60);
      const tag = cleanText(body.tag, 60);
      const jogos = cleanGames(body.jogos);
      if (!parseKey(body.key) || !nome || !jogos) {
        return json(request, { error: "invalid_input" }, 400);
      }

      const people = await loadPeople(env);
      const person = personForKey(people, body.key);
      if (!person || person.active !== true) {
        return json(request, { error: "unauthorized" }, 401);
      }

      person.nome = nome;
      person.tag = tag || null;
      person.jogos = jogos;
      await env.PEOPLE.put("people", JSON.stringify(people));
      return json(request, publicPeople(people, person));
    }

    if (request.method === "POST" && url.pathname === "/admin") {
      let body;
      try {
        body = await request.json();
      } catch {
        return json(request, { error: "invalid_json" }, 400);
      }

      const people = await loadPeople(env);
      const requester = personForKey(people, body.key);
      if (!isAdmin(requester)) {
        return json(request, { error: "unauthorized" }, 401);
      }

      const targetNumber = normalizeNumber(body.numero);
      const target = people.find((item) => normalizeNumber(item.numero) === targetNumber);
      if (!target) {
        return json(request, { error: "not_found" }, 404);
      }

      if (body.action === "remove-pending") {
        if (target.admin === true) {
          return json(request, { error: "cannot_remove_admin" }, 400);
        }
        people.splice(people.indexOf(target), 1);
      } else if (body.action === "activate") {
        target.active = true;
      } else if (body.action === "grant-admin") {
        target.active = true;
        target.admin = true;
      } else if (body.action === "revoke-admin") {
        if (target === requester) {
          return json(request, { error: "cannot_revoke_self" }, 400);
        }
        target.admin = false;
      } else {
        return json(request, { error: "invalid_input" }, 400);
      }

      await env.PEOPLE.put("people", JSON.stringify(people));
      return json(request, people);
    }

    return json(request, { error: "not_found" }, 404);
  },
};
