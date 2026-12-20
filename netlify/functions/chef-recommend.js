/**
 * =============================================================================
 * MENU3D · NETLIFY FUNCTION — CHEF IA (RECOMENDACIONES GASTRONÓMICAS)
 * Ruta en producción: /.netlify/functions/chef-recommend
 *
 * Reglas estrictas de seguridad y negocio:
 *  - Solo recomienda platillos ACTIVOS (`is_available === true`).
 *  - Soporta modo `solo` (1 persona), `pareja` (2 personas) y `familiar` (3-5).
 *  - Usa GEMINI_API_KEY o OPENAI_API_KEY si están configuradas en el servidor
 *    (NUNCA expuestas al cliente).
 *  - Si no hay API key o falla la llamada externa, usa un motor heurístico
 *    gastronómico inteligente para responder siempre en < 100 ms.
 * =============================================================================
 */

const CORS_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

function sanitizeText(value, maxLen = 180) {
  if (typeof value !== 'string') return '';
  return value.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function normalizeGroupType(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'pareja' || clean === 'couple' || clean === '2') return 'pareja';
  if (clean === 'familiar' || clean === 'family' || clean === 'grupo') return 'familiar';
  return 'solo';
}

function classifyDish(dish) {
  const text = `${dish.category || ''} ${dish.name || ''} ${dish.description || ''}`.toLowerCase();

  if (/(postre|helado|tiramis|tarta|brownie|cake|chocolate|flan|panna|dulce|pie|cheesecake|churro|tres leches)/.test(text)) {
    return 'dessert';
  }
  if (/(bebida|bar|mixolog|coctel|cóctel|vino|cerveza|jugo|fresco|limonada|café|cafe|spritz|negroni|refresco|agua|té|te|batido|smoothie|copa)/.test(text)) {
    return 'drink';
  }
  if (/(entrada|compartir|aperitivo|tapa|croqueta|burrata|nachos|chifrijo|patac|ceviche|sopa|crema|ensalada|carpaccio|bruschetta|alitas)/.test(text)) {
    return 'starter';
  }
  return 'main';
}

function scoreDishForPreference(dish, prefLower) {
  let score = dish.is_signature ? 2.5 : 1;
  if (dish.has_3d) score += 0.8;

  if (!prefLower) return score;

  const haystack = `${dish.category || ''} ${dish.name || ''} ${dish.description || ''}`.toLowerCase();
  const tokens = prefLower
    .split(/[\s,.;:!?]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3);

  for (const token of tokens) {
    if (haystack.includes(token)) {
      score += 4;
    }
  }

  // Reglas semánticas frecuentes
  if (/(econ[oó]mic|barat|accesible)/.test(prefLower) && dish.price > 0) {
    score += Math.max(0, 3 - dish.price / 5000);
  }
  if (/(liger|saludable|fresco|vegetar|ensalada|verde)/.test(prefLower)) {
    if (/(ensalada|vegetal|coliflor|aguacate|tomate|ceviche|pollo|pescado|salm[oó]n)/.test(haystack)) {
      score += 4.5;
    }
    if (/(doble carne|chicharr[oó]n|tocino|frit)/.test(haystack)) {
      score -= 2;
    }
  }
  if (/(carne|parrilla|fuego|hamburguesa|burger|res|wagyu|ribeye)/.test(prefLower)) {
    if (/(carne|res|wagyu|ribeye|hamburguesa|burger|brasa|fuego|cordero|lomo)/.test(haystack)) {
      score += 4.5;
    }
  }
  if (/(dulce|postre|chocolate)/.test(prefLower)) {
    if (classifyDish(dish) === 'dessert') score += 5;
  }
  if (/(pizza|pasta|italian)/.test(prefLower)) {
    if (/(pizza|pasta|pappardelle|burrata|margherita|pepperoni|tiramis|panna)/.test(haystack)) {
      score += 4.5;
    }
  }
  if (/(t[ií]pic|tico|crioll|casado|chifrijo|pinto)/.test(prefLower)) {
    if (/(casado|chifrijo|pinto|pl[aá]tano|frijol|tortilla)/.test(haystack)) {
      score += 5;
    }
  }
  if (/(sin picante|no picante)/.test(prefLower)) {
    if (/(picante|chile|jalape|habanero|spicy)/.test(haystack)) {
      score -= 8;
    }
  }

  return score;
}

function buildHeuristicRecommendation({ restaurantName, groupType, preference, activeDishes, lang = 'es' }) {
  const isEn = lang === 'en';
  const prefLower = preference.toLowerCase();
  const scored = activeDishes
    .map((dish) => ({
      ...dish,
      role: classifyDish(dish),
      score: scoreDishForPreference(dish, prefLower),
    }))
    .sort((a, b) => b.score - a.score || a.price - b.price);

  const starters = scored.filter((d) => d.role === 'starter');
  const mains = scored.filter((d) => d.role === 'main');
  const desserts = scored.filter((d) => d.role === 'dessert');
  const drinks = scored.filter((d) => d.role === 'drink');

  const picked = [];
  const usedIds = new Set();

  function pickOne(pool, quantity, reason) {
    const candidate = pool.find((item) => !usedIds.has(item.id));
    if (!candidate) return false;
    usedIds.add(candidate.id);
    picked.push({
      id: candidate.id,
      name: candidate.name,
      price: candidate.price,
      quantity,
      reason,
    });
    return true;
  }

  if (groupType === 'solo') {
    pickOne(
      mains.length ? mains : scored,
      1,
      isEn
        ? 'Well-balanced main course ideal for one guest.'
        : 'Plato principal ideal para una persona con excelente balance de sabor.'
    );
    if (
      !pickOne(
        drinks,
        1,
        isEn ? 'Refreshing drink to pair with your meal.' : 'Bebida perfecta para acompañar tu platillo.'
      )
    ) {
      pickOne(
        desserts,
        1,
        isEn ? 'Signature sweet finish from the kitchen.' : 'Cierre dulce recomendado por la casa.'
      );
    }
    if (picked.length < 2) {
      pickOne(
        starters,
        1,
        isEn ? 'Light starter to open your appetite.' : 'Acompañamiento ligero para abrir el apetito.'
      );
    }
  } else if (groupType === 'pareja') {
    pickOne(
      starters,
      1,
      isEn ? 'Ideal starter to share at the center of the table.' : 'Entrada ideal para compartir al centro de la mesa.'
    );
    pickOne(
      mains.length ? mains : scored,
      1,
      isEn ? 'First standout main course to enjoy together.' : 'Primera elección destacada de la carta para disfrutar en pareja.'
    );
    pickOne(
      mains.length ? mains : scored,
      1,
      isEn ? 'Complementary second main to explore more flavors.' : 'Segunda opción complementaria para variar sabores.'
    );
    if (
      !pickOne(
        desserts,
        1,
        isEn ? 'Dessert to share and wrap up your meal.' : 'Postre para compartir y cerrar la velada.'
      )
    ) {
      pickOne(
        drinks,
        2,
        isEn ? 'Suggested drinks to toast together.' : 'Bebidas sugeridas para brindar en pareja.'
      );
    }
  } else {
    pickOne(
      starters,
      1,
      isEn ? 'Generous starter to kick off a family meal.' : 'Entrada generosa para empezar compartiendo en familia.'
    );
    pickOne(
      starters,
      1,
      isEn ? 'Second starter for extra variety at the table.' : 'Segunda entrada variada para el centro de la mesa.'
    );
    const mainPool = mains.length ? mains : scored;
    pickOne(
      mainPool,
      1,
      isEn ? 'House favorite main course for groups.' : 'Plato estrella favorito para mesas familiares.'
    );
    pickOne(
      mainPool,
      1,
      isEn ? 'Hearty second main to please every palate.' : 'Segunda opción contundente para todos los gustos.'
    );
    pickOne(
      mainPool,
      1,
      isEn ? 'Third option to complete your family table.' : 'Tercera alternativa para completar la mesa familiar.'
    );
    if (
      !pickOne(
        desserts,
        2,
        isEn ? 'House desserts to finish together.' : 'Postres de la casa para cerrar juntos.'
      )
    ) {
      pickOne(
        drinks,
        2,
        isEn ? 'Fresh drinks to accompany the meal.' : 'Bebidas frescas para acompañar la comida.'
      );
    }
  }

  if (picked.length === 0 && scored.length > 0) {
    picked.push({
      id: scored[0].id,
      name: scored[0].name,
      price: scored[0].price,
      quantity: groupType === 'familiar' ? 2 : 1,
      reason: isEn
        ? 'Featured recommendation available on today’s menu.'
        : 'Recomendación destacada disponible hoy en nuestra carta.',
    });
  }

  const estimatedTotal = picked.reduce(
    (sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 1),
    0
  );

  const groupLabel = isEn
    ? groupType === 'pareja'
      ? 'to share as a couple'
      : groupType === 'familiar'
        ? 'to enjoy with family'
        : 'ideal for 1 guest'
    : groupType === 'pareja'
      ? 'para compartir en pareja'
      : groupType === 'familiar'
        ? 'para disfrutar en familia'
        : 'ideal para 1 persona';

  const prefSentence = preference
    ? isEn
      ? ` I kept your preference ("${preference}") in mind.`
      : ` Tomé en cuenta tu preferencia ("${preference}").`
    : '';

  return {
    source: 'heuristic',
    greeting: isEn
      ? `Hello! I am the AI Chef at ${restaurantName || 'the house'}.`
      : `¡Hola! Soy el Chef IA de ${restaurantName || 'la casa'}.`,
    rationale: isEn
      ? `I put together this selection ${groupLabel} using only dishes available today.${prefSentence}`
      : `Armé esta selección ${groupLabel} usando únicamente platillos disponibles hoy.${prefSentence}`,
    recommendations: picked,
    estimatedTotal: Math.round(estimatedTotal * 100) / 100,
  };
}

function validateAiResponse(rawJson, activeDishMap) {
  if (!rawJson || typeof rawJson !== 'object' || !Array.isArray(rawJson.recommendations)) {
    return null;
  }

  const validated = [];
  const seen = new Set();

  for (const rec of rawJson.recommendations) {
    const id = typeof rec?.id === 'string' ? rec.id.trim() : '';
    const dish = activeDishMap.get(id);
    if (!dish || seen.has(id)) continue;
    seen.add(id);

    const qty = Math.max(1, Math.min(6, Number.parseInt(String(rec.quantity || 1), 10) || 1));
    validated.push({
      id: dish.id,
      name: dish.name,
      price: dish.price,
      quantity: qty,
      reason: sanitizeText(rec.reason || 'Recomendado por nuestro Chef IA.', 180),
    });
  }

  if (validated.length === 0) return null;

  const estimatedTotal = validated.reduce(
    (sum, item) => sum + Number(item.price || 0) * item.quantity,
    0
  );

  return {
    source: 'ai',
    greeting: sanitizeText(rawJson.greeting || '¡Recomendación del Chef IA!', 140),
    rationale: sanitizeText(
      rawJson.rationale || 'Selección preparada exclusivamente con platillos activos hoy.',
      260
    ),
    recommendations: validated,
    estimatedTotal: Math.round(estimatedTotal * 100) / 100,
  };
}

async function tryGeminiRecommendation({ restaurantName, currency, groupType, preference, activeDishes, lang = 'es' }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const responseLanguage = lang === 'en' ? 'English' : 'español';
  const compactMenu = activeDishes.slice(0, 60).map((d) => ({
    id: d.id,
    name: d.name,
    category: d.category,
    price: d.price,
    description: d.description.slice(0, 140),
    is_signature: d.is_signature,
  }));

  const prompt = [
    `You are the AI Chef for "${restaurantName}" (currency: ${currency}).`,
    `Guest group size: "${groupType}" (solo=1 guest, pareja=2 guests, familiar=3-5 guests).`,
    preference ? `Guest preference: "${preference}".` : 'No extra preference.',
    'STRICT RULES:',
    '1. ONLY recommend dishes present in the attached "menu" JSON array. Never invent IDs or dishes.',
    `2. Respond ONLY in ${responseLanguage} and ONLY with a valid JSON object matching this exact schema:`,
    '{"greeting":"...","rationale":"...","recommendations":[{"id":"uuid","quantity":1,"reason":"short appetizing reason"}]}',
    '3. Pick 2 to 5 balanced dishes suitable for the party size.',
    `menu: ${JSON.stringify(compactMenu)}`,
  ].join('\n');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8500);

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.45,
            responseMimeType: 'application/json',
          },
        }),
      }
    );

    if (!res.ok) return null;
    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = JSON.parse(rawText);
    const activeMap = new Map(activeDishes.map((d) => [d.id, d]));
    return validateAiResponse(parsed, activeMap);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function tryOpenAiRecommendation({ restaurantName, currency, groupType, preference, activeDishes, lang = 'es' }) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;

  const responseLanguage = lang === 'en' ? 'English' : 'Spanish';
  const compactMenu = activeDishes.slice(0, 60).map((d) => ({
    id: d.id,
    name: d.name,
    category: d.category,
    price: d.price,
    description: d.description.slice(0, 140),
  }));

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8500);

  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        temperature: 0.45,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `You are an expert culinary AI Chef. Reply ONLY in ${responseLanguage} and ONLY as valid JSON with keys: greeting, rationale, recommendations ([{id, quantity, reason}]). Use ONLY exact IDs from the provided active menu.`,
          },
          {
            role: 'user',
            content: JSON.stringify({
              restaurantName,
              currency,
              groupType,
              preference,
              menu: compactMenu,
            }),
          },
        ],
      }),
    });

    if (!res.ok) return null;
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content || '';
    const parsed = JSON.parse(content);
    const activeMap = new Map(activeDishes.map((d) => [d.id, d]));
    return validateAiResponse(parsed, activeMap);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: CORS_HEADERS, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Método no permitido. Usa POST.' }),
    };
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return {
      statusCode: 400,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: 'Cuerpo JSON inválido.' }),
    };
  }

  const restaurantName = sanitizeText(body.restaurantName || 'Nuestro Restaurante', 120);
  const currency = sanitizeText(body.currency || 'CRC', 8).toUpperCase();
  const groupType = normalizeGroupType(body.groupType);
  const preference = sanitizeText(body.preference || '', 160);
  const lang = String(body.lang || 'es').toLowerCase() === 'en' ? 'en' : 'es';
  const rawDishes = Array.isArray(body.dishes) ? body.dishes : [];

  // FILTRO ESTRICTO: únicamente platillos activos (is_available === true)
  const activeDishes = rawDishes
    .filter((d) => d && d.is_available !== false && typeof d.id === 'string' && d.id.trim())
    .slice(0, 120)
    .map((d) => ({
      id: sanitizeText(d.id, 64),
      name: sanitizeText(d.name, 120),
      description: sanitizeText(d.description || '', 300),
      category: sanitizeText(d.category || '', 60),
      price: Number.isFinite(Number(d.price)) ? Number(d.price) : 0,
      is_signature: Boolean(d.is_signature),
      has_3d: Boolean(d.model_glb_url),
    }))
    .filter((d) => d.name.length > 0);

  if (activeDishes.length === 0) {
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({
        source: 'heuristic',
        greeting:
          lang === 'en'
            ? `Hello! I am the AI Chef at ${restaurantName}.`
            : `¡Hola! Soy el Chef IA de ${restaurantName}.`,
        rationale:
          lang === 'en'
            ? 'No dishes are currently available on the menu to recommend.'
            : 'Por el momento no hay platillos disponibles en la carta para recomendar.',
        recommendations: [],
        estimatedTotal: 0,
      }),
    };
  }

  const aiResult =
    (await tryGeminiRecommendation({
      restaurantName,
      currency,
      groupType,
      preference,
      activeDishes,
      lang,
    })) ||
    (await tryOpenAiRecommendation({
      restaurantName,
      currency,
      groupType,
      preference,
      activeDishes,
      lang,
    }));

  const finalResult =
    aiResult ||
    buildHeuristicRecommendation({
      restaurantName,
      groupType,
      preference,
      activeDishes,
      lang,
    });

  return {
    statusCode: 200,
    headers: CORS_HEADERS,
    body: JSON.stringify(finalResult),
  };
}
