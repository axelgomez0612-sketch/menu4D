/**
 * =============================================================================
 * MENU3D · SERVICIO DEL CHEF IA (RECOMENDACIONES DE PLATILLOS ACTIVOS)
 * Capa: Lógica de Negocio / Servicios (src/services/chef.service.js)
 *
 * Consume `/.netlify/functions/chef-recommend` (sin ninguna API key en el
 * cliente) filtrando estrictamente `is_available === true` antes y después
 * de la consulta. Incluye fallback heurístico local si el endpoint no responde.
 * =============================================================================
 */

import { sanitizePlainText } from '../utils/sanitize.js';

function localFallbackRecommendation({ restaurantName, groupType, preference, activeDishes, lang = 'es' }) {
  const isEn = lang === 'en';
  const pref = preference.toLowerCase();
  const sorted = [...activeDishes].sort((a, b) => {
    const aText = `${a.category} ${a.name} ${a.description}`.toLowerCase();
    const bText = `${b.category} ${b.name} ${b.description}`.toLowerCase();
    const aMatch = pref && aText.includes(pref) ? 3 : 0;
    const bMatch = pref && bText.includes(pref) ? 3 : 0;
    return (bMatch + (b.is_signature ? 1 : 0)) - (aMatch + (a.is_signature ? 1 : 0));
  });

  const targetCount = groupType === 'familiar' ? 4 : groupType === 'pareja' ? 3 : 2;
  const picks = sorted.slice(0, Math.min(targetCount, sorted.length)).map((dish) => ({
    id: dish.id,
    name: dish.name,
    price: Number(dish.price || 0),
    quantity: 1,
    reason: dish.is_signature
      ? isEn
        ? 'House signature dish available today.'
        : 'Plato destacado de la casa disponible hoy.'
      : isEn
        ? 'Great seasonal choice available today.'
        : 'Excelente opción disponible hoy en nuestra carta.',
  }));

  const estimatedTotal = picks.reduce((sum, item) => sum + item.price * item.quantity, 0);

  return {
    source: 'heuristic',
    greeting: isEn
      ? `Hello! I am the AI Chef at ${restaurantName || 'the house'}.`
      : `¡Hola! Soy el Chef IA de ${restaurantName || 'la casa'}.`,
    rationale: isEn
      ? `Curated selection for ${
          groupType === 'pareja' ? 'a couple' : groupType === 'familiar' ? 'a family' : '1 guest'
        } using only dishes available today.`
      : `Selección sugerida para ${
          groupType === 'pareja' ? 'pareja' : groupType === 'familiar' ? 'familia' : '1 persona'
        } con platillos disponibles hoy.`,
    recommendations: picks,
    estimatedTotal: Math.round(estimatedTotal * 100) / 100,
  };
}

export const chefService = {
  /**
   * Solicita recomendaciones gastronómicas al endpoint serverless de Chef IA.
   * @param {{
   *   restaurantName: string,
   *   currency: string,
   *   groupType: 'solo' | 'pareja' | 'familiar',
   *   preference?: string,
   *   categories: Array<{ name: string, products: Array<any> }>
   * }} params
   */
  async getRecommendations({
    restaurantName,
    currency = 'CRC',
    groupType = 'solo',
    preference = '',
    categories = [],
    lang = 'es',
  }) {
    const cleanLang = lang === 'en' ? 'en' : 'es';
    const cleanPref = sanitizePlainText(preference, { maxLength: 160 });

    // Filtro estricto en cliente: SOLO platillos activos (`is_available !== false`)
    const activeDishes = [];
    const activeById = new Map();

    for (const cat of categories) {
      const products = Array.isArray(cat.products) ? cat.products : [];
      for (const prod of products) {
        if (prod.is_available === false) continue;
        const localizedName =
          cleanLang === 'en' && prod.name_en ? prod.name_en : prod.name;
        const localizedDesc =
          cleanLang === 'en' && prod.description_en
            ? prod.description_en
            : prod.description || '';
        const item = {
          id: prod.id,
          name: localizedName,
          description: localizedDesc,
          category: cat.name || '',
          price: Number(prod.price || 0),
          is_signature: Boolean(prod.is_signature),
          is_available: true,
          model_glb_url: prod.model_glb_url || null,
          image_2d_url: prod.image_2d_url || null,
        };
        activeDishes.push(item);
        activeById.set(prod.id, prod);
      }
    }

    if (activeDishes.length === 0) {
      return {
        source: 'heuristic',
        greeting:
          cleanLang === 'en'
            ? `Hello! I am the AI Chef at ${restaurantName}.`
            : `¡Hola! Soy el Chef IA de ${restaurantName}.`,
        rationale:
          cleanLang === 'en'
            ? 'No dishes are currently available to recommend.'
            : 'Actualmente no hay platillos disponibles para recomendar.',
        recommendations: [],
        estimatedTotal: 0,
      };
    }

    try {
      const resp = await fetch('/.netlify/functions/chef-recommend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          restaurantName,
          currency,
          groupType,
          preference: cleanPref,
          lang: cleanLang,
          dishes: activeDishes,
        }),
      });

      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }

      const data = await resp.json();
      const verifiedRecs = Array.isArray(data?.recommendations)
        ? data.recommendations
            .filter((rec) => activeById.has(rec?.id))
            .map((rec) => {
              const prod = activeById.get(rec.id);
              const displayName =
                cleanLang === 'en' && prod.name_en ? prod.name_en : prod.name;
              return {
                id: prod.id,
                product: prod,
                name: displayName,
                price: Number(prod.price || 0),
                quantity: Math.max(1, Math.min(6, Number(rec.quantity || 1))),
                reason: sanitizePlainText(
                  rec.reason ||
                    (cleanLang === 'en' ? 'Recommended by AI Chef.' : 'Recomendación del Chef IA.'),
                  200
                ),
              };
            })
        : [];

      if (verifiedRecs.length === 0) {
        const fb = localFallbackRecommendation({
          restaurantName,
          groupType,
          preference: cleanPref,
          activeDishes,
          lang: cleanLang,
        });
        return {
          ...fb,
          recommendations: fb.recommendations.map((r) => ({
            ...r,
            product: activeById.get(r.id),
          })),
        };
      }

      return {
        source: data.source || 'heuristic',
        greeting: sanitizePlainText(
          data.greeting || (cleanLang === 'en' ? `AI Chef · ${restaurantName}` : `Chef IA · ${restaurantName}`),
          140
        ),
        rationale: sanitizePlainText(data.rationale || '', 260),
        recommendations: verifiedRecs,
        estimatedTotal: verifiedRecs.reduce((s, r) => s + r.price * r.quantity, 0),
      };
    } catch {
      const fb = localFallbackRecommendation({
        restaurantName,
        groupType,
        preference: cleanPref,
        activeDishes,
        lang: cleanLang,
      });
      return {
        ...fb,
        recommendations: fb.recommendations.map((r) => ({
          ...r,
          product: activeById.get(r.id),
        })),
      };
    }
  },
};
