/**
 * =============================================================================
 * MENU4D-CR · INTERNACIONALIZACIÓN BILINGÜE (ES / EN) Y CONVERSIÓN A USD
 * Capa: Utilidades (src/utils/i18n.js)
 *
 * - Soporta estrictamente Español (`es`, defecto) e Inglés (`en`).
 * - Persiste la preferencia en `localStorage` (`menu4d.lang`).
 * - Convierte automáticamente precios de CRC a USD (`$12.50`) cuando `lang === 'en'`
 *   usando `restaurant.exchange_rate_usd` (defecto 510), manteniendo los cálculos
 *   y guardado real en CRC en servidor.
 * =============================================================================
 */

import { formatColonPrice } from '../components/ui/brand-theme.js';
import { cleanDisplayText } from './sanitize.js';
import { resolveTaxConfig } from './tax-calculator.js';

const LANG_STORAGE_KEY = 'menu4d.lang';

const CATEGORY_EN_MAP = Object.freeze({
  'todas': 'All',
  'menú principal': 'Main Menu',
  'menu principal': 'Main Menu',
  'entradas': 'Starters',
  'entradas para compartir': 'Starters to Share',
  'aperitivos': 'Appetizers',
  'fuertes': 'Mains',
  'platos fuertes': 'Main Courses',
  'pasta artesanal': 'Artisan Pasta',
  'pastas': 'Pasta',
  'pizzas': 'Pizzas',
  'hamburguesas': 'Burgers',
  'cocina de fuego': 'Wood-Fired Grill',
  'carnes': 'Steaks & Grill',
  'mariscos': 'Seafood',
  'vegetales y ensaladas': 'Vegetables & Salads',
  'ensaladas': 'Salads',
  'postres': 'Desserts',
  'postres de la casa': 'House Desserts',
  'bebidas': 'Drinks',
  'bar y mixología': 'Bar & Mixology',
  'bar y mixologia': 'Bar & Mixology',
  'cocteles': 'Cocktails',
  'cócteles': 'Cocktails',
  'cafetería': 'Coffee & Tea',
  'cafeteria': 'Coffee & Tea',
  'desayunos': 'Breakfast',
  'acompañamientos': 'Sides',
});

const DICTIONARY = Object.freeze({
  es: {
    loadingEyebrow: 'CARGANDO CARTA',
    loadingTitle: 'Preparando tu mesa…',
    menuUnavailable: 'CARTA NO DISPONIBLE',
    menuUnavailableSub: 'Verifica el código QR o explora la carta de ejemplo.',
    viewSampleMenu: 'Ver carta de ejemplo',
    goToPanel: 'Ir al panel',
    demoBanner: 'Vista de ejemplo · {name}',
    enterPanel: 'Entrar al panel',
    tableLabel: 'Mesa {n}',
    fromHome: 'Desde casa',
    reserveBtn: 'Reservar',
    reserveTableBtn: 'Reservar mesa',
    callWaiter: 'Llamar al mesero',
    callingWaiter: 'Avisando…',
    waiterCalled: 'Mesero avisado',
    waiterCalledToast: 'Mesero avisado · Mesa {n}',
    requestBill: 'Pedir cuenta',
    chefAi: 'Chef IA',
    allCategories: 'Todas',
    cardCategoryMeta: 'Carta · {count} {unit}',
    dishSingular: 'platillo',
    dishPlural: 'platillos',
    plateSingular: 'plato',
    platePlural: 'platos',
    noDishesInCategory: 'Aún no hay platillos disponibles en esta categoría.',
    noDishesPublished: 'Este restaurante aún no tiene platillos publicados en su carta.',
    soldOut: 'Agotado',
    soldOutToast: 'Este platillo está agotado por ahora',
    addedToOrderToast: '{name} agregado al pedido',
    arBadge: 'Ver en 3D / AR',
    // Bill inline
    billRequestedTitle: 'Cuenta solicitada · {method}',
    billRequestedToast: 'Cuenta solicitada · {method} · el salón ya fue notificado',
    billChangeBtn: 'Cambiar',
    billTotalTable: 'Total Mesa {n} · en tu pedido',
    billChooseMethod: 'Mesa {n} · elige tu método de pago',
    billRequestFallback: 'Solicitar',
    payCard: 'Tarjeta',
    paySinpe: 'SINPE',
    payCash: 'Efectivo',
    payCardDetail: 'El mesero trae el datáfono a tu mesa',
    paySinpeDetailPhone: 'Transfiere al {phone}; el salón verifica el comprobante',
    paySinpeDetailNoPhone: 'Realiza la transferencia SINPE; el salón verifica el comprobante',
    payCashDetail: 'El mesero trae tu cuenta; indica con cuánto pagas',
    sinpeLabel: 'SINPE MÓVIL DEL RESTAURANTE',
    sinpeAmount: 'Monto a transferir: {amount}',
    copyNumber: 'Copiar número',
    sinpeCopiedToast: 'Número SINPE ({phone}) copiado',
    // Cart & taxes
    addDishHintToast: 'Agrega al menos un platillo con el botón +',
    cartTitleHome: 'Pedido desde casa',
    cartTitleTable: 'Tu pedido · Mesa {n}',
    cartSubtitle: 'Revisa tus platillos y confirma para enviar',
    itemNotePlaceholder: 'Nota rápida (ej. sin cebolla, término 3/4, salsa aparte)',
    subtotalLabel: 'Subtotal',
    ivaLabel: 'IVA ({rate}%)',
    ivaIncludedLabel: 'IVA incluido ({rate}%)',
    serviceLabel: 'Servicio ({rate}%)',
    serviceIncludedLabel: 'Servicio incluido ({rate}%)',
    totalLabel: 'Total',
    yourNameLabel: 'Tu nombre',
    yourNameOptionalLabel: 'Tu nombre (opcional)',
    yourNamePlaceholder: 'Tu nombre completo',
    yourNameOptionalPlaceholder: 'Tu nombre (opcional)',
    phoneLabel: 'Teléfono',
    addressLabel: 'Dirección o retiro',
    addressPlaceholder: 'Dirección exacta o escribe Retiro en local',
    sendHomeOrder: 'Enviar pedido desde casa',
    sendTableOrder: 'Enviar pedido · Mesa {n}',
    sendingOrder: 'Enviando pedido…',
    orderSentToast: 'Pedido #{code} enviado',
    orderTicketLabel: 'Comanda #{code}',
    orderReceivedTitle: 'Pedido recibido',
    orderReceivedHome: 'Tu pedido llegó a recepción de Pedidos Casa. Al aceptarlo pasará de inmediato a cocina.',
    orderReceivedTable: 'Tu pedido de Mesa {n} llegó al salón. En breve el mesero lo envía a cocina.',
    confirmedTotal: 'Total confirmado',
    backToMenu: 'Volver a la carta',
    // Active order banner
    activeOrderTitle: 'Pedido activo #{code}',
    statusPending: 'Recibido en salón · esperando confirmación',
    statusAccepted: 'Aceptado · en cola de cocina',
    statusPreparing: 'Preparándose en cocina',
    statusReady: 'Listo · en camino a tu mesa',
    pillReady: 'Listo',
    pillKitchen: 'Cocina',
    pillInProgress: 'En curso',
    pillRejected: 'Rechazado',
    orderRejectedTitle: 'Pedido rechazado · #{code}',
    orderRejectedReason: 'Motivo: {reason}',
    orderRejectedNoReason: 'El restaurante no pudo aceptar tu pedido en este momento.',
    dismissBtn: 'Cerrar aviso',
    // Chef AI
    chefSubtitle: 'Asistente gastronómico',
    chefTitle: 'Chef IA',
    chefSolo: '1 persona',
    chefSoloSub: 'Individual',
    chefCouple: 'Pareja',
    chefCoupleSub: '2 personas',
    chefFamily: 'Familiar',
    chefFamilySub: '3 a 5',
    chefPrefLabel: 'Preferencia opcional',
    chefPrefPlaceholder: 'Antojo o restricción opcional (ligero, sin picante, carnes…)',
    chefAskBtn: 'Ver recomendación',
    chefAskAgainBtn: 'Nueva recomendación',
    chefLoadingBtn: 'Preparando sugerencia…',
    chefNoDishes: 'No hay platillos disponibles en este momento.',
    chefAddBtn: 'Agregar',
    chefAddComboBtn: 'Agregar combinación · {total}',
    chefComboToast: 'Combinación agregada al pedido ({count} platos)',
    // Reservations
    resTitle: 'Reservar mesa',
    resNameLabel: 'Nombre completo',
    resPhoneLabel: 'Teléfono',
    resPartyLabel: 'Personas',
    resDateLabel: 'Fecha',
    resTimeLabel: 'Hora',
    resNotesLabel: 'Notas (opcional)',
    resNotesPlaceholder: 'Ocasión especial, terraza, silla infantil… (opcional)',
    resSubmitBtn: 'Solicitar reserva',
    resSubmittingBtn: 'Registrando reserva…',
    resSuccessLabel: 'Reserva registrada',
    resSuccessToast: 'Reserva registrada correctamente',
    personSingular: 'persona',
    personPlural: 'personas',
    // AR Bottom Sheet
    arRotate360: 'Rotar 360°',
    arViewOnTable: 'Ver en mi mesa (AR)',
    arAddPrice: 'Agregar · {price}',
    arNoDesc: 'Platillo preparado al momento con ingredientes frescos de la casa.',
    arDetailLabel: 'Detalle del platillo',
    arExploreBtn: 'Explorar en 3D / AR',
    arAddBtn: 'Agregar',
    arScalePill: 'ESCALA REAL 3D',
    arLoadingModel: 'Cargando modelo 3D',
    arAngleFront: 'Frente',
    arAngleTop: 'Arriba',
    arAngleSide: 'Lado',
    arAngleBack: 'Detrás',
    arDeviceHint: 'Abre esta carta en Chrome (Android con ARCore) o Safari (iPhone) para proyectar en tu mesa.',
    arFallbackPhoto: 'Mostrando fotografía del platillo; modelo 3D pendiente.',
    arLoadError: 'No se pudo cargar el modelo 3D; mostramos la fotografía.',
    arInitError: 'No se pudo inicializar el visor 3D.',
    // Footer credit & Exchange rate footer note
    footerCredit: 'Menú digital creado por ',
    refRateNote: 'Tipo de cambio referencial: ₡{rate} = $1 USD · El cobro se procesa en CRC.',
    closeLabel: 'Cerrar',
    // Side note
    sideNoteEyebrow: 'PANEL 1',
    sideNoteTitle: 'Carta digital del comensal',
    sideNoteBullet1: 'Se abre al escanear el QR de la mesa; la mesa queda asociada al pedido.',
    sideNoteBullet2: 'La etiqueta 3D / AR abre el visor del platillo a escala real.',
    sideNoteBullet3: 'Llamar al mesero y pedir cuenta generan alertas en vivo en el panel Salón.',
    sideNoteBullet4: 'Al enviar la comanda aparece en Salón para aceptar y luego pasa a Cocina.',
    sideNoteBullet5: 'Logo, color de marca y reservas se controlan desde Admin · Personalización.',
  },
  en: {
    loadingEyebrow: 'LOADING MENU',
    loadingTitle: 'Preparing your table…',
    menuUnavailable: 'MENU UNAVAILABLE',
    menuUnavailableSub: 'Please verify the QR code or explore the sample menu.',
    viewSampleMenu: 'View sample menu',
    goToPanel: 'Staff login',
    demoBanner: 'Sample preview · {name}',
    enterPanel: 'Staff login',
    tableLabel: 'Table {n}',
    fromHome: 'Delivery / Pickup',
    reserveBtn: 'Reserve',
    reserveTableBtn: 'Reserve Table',
    callWaiter: 'Call Waiter',
    callingWaiter: 'Calling…',
    waiterCalled: 'Waiter notified',
    waiterCalledToast: 'Waiter notified · Table {n}',
    requestBill: 'Request Bill',
    chefAi: 'AI Chef',
    allCategories: 'All',
    cardCategoryMeta: 'Menu · {count} {unit}',
    dishSingular: 'dish',
    dishPlural: 'dishes',
    plateSingular: 'item',
    platePlural: 'items',
    noDishesInCategory: 'No dishes available in this category yet.',
    noDishesPublished: 'This restaurant has no published dishes yet.',
    soldOut: 'Sold out',
    soldOutToast: 'This dish is currently sold out',
    addedToOrderToast: '{name} added to your order',
    arBadge: 'View in 3D / AR',
    // Bill inline
    billRequestedTitle: 'Bill requested · {method}',
    billRequestedToast: 'Bill requested · {method} · staff notified',
    billChangeBtn: 'Change',
    billTotalTable: 'Table {n} total · in your order',
    billChooseMethod: 'Table {n} · choose payment method',
    billRequestFallback: 'Request',
    payCard: 'Card',
    paySinpe: 'SINPE',
    payCash: 'Cash',
    payCardDetail: 'A waiter will bring the card terminal to your table',
    paySinpeDetailPhone: 'Transfer to {phone}; staff will verify the receipt',
    paySinpeDetailNoPhone: 'Complete your SINPE transfer; staff will verify it',
    payCashDetail: 'A waiter will bring your bill to your table',
    sinpeLabel: 'RESTAURANT SINPE MÓVIL',
    sinpeAmount: 'Amount to transfer: {amount}',
    copyNumber: 'Copy number',
    sinpeCopiedToast: 'SINPE number ({phone}) copied',
    // Cart & taxes
    addDishHintToast: 'Add at least one dish using the + button',
    cartTitleHome: 'Delivery / Pickup Order',
    cartTitleTable: 'Your Order · Table {n}',
    cartSubtitle: 'Review your items and confirm to send',
    itemNotePlaceholder: 'Quick note (e.g. no onions, medium-rare, sauce on side)',
    subtotalLabel: 'Subtotal',
    ivaLabel: 'VAT ({rate}%)',
    ivaIncludedLabel: 'VAT included ({rate}%)',
    serviceLabel: 'Service Charge ({rate}%)',
    serviceIncludedLabel: 'Service included ({rate}%)',
    totalLabel: 'Total',
    yourNameLabel: 'Your name',
    yourNameOptionalLabel: 'Your name (optional)',
    yourNamePlaceholder: 'Full name',
    yourNameOptionalPlaceholder: 'Your name (optional)',
    phoneLabel: 'Phone',
    addressLabel: 'Address or pickup',
    addressPlaceholder: 'Delivery address or write Local Pickup',
    sendHomeOrder: 'Place Delivery / Pickup Order',
    sendTableOrder: 'Send Order · Table {n}',
    sendingOrder: 'Sending order…',
    orderSentToast: 'Order #{code} sent',
    orderTicketLabel: 'Ticket #{code}',
    orderReceivedTitle: 'Order received',
    orderReceivedHome: 'Your order reached our takeaway desk and will go straight to the kitchen once confirmed.',
    orderReceivedTable: 'Your order for Table {n} reached the floor team and will be sent to the kitchen shortly.',
    confirmedTotal: 'Confirmed total',
    backToMenu: 'Back to menu',
    // Active order banner
    activeOrderTitle: 'Active order #{code}',
    statusPending: 'Received · waiting for staff confirmation',
    statusAccepted: 'Accepted · queued in kitchen',
    statusPreparing: 'Being prepared in kitchen',
    statusReady: 'Ready · on its way to your table',
    pillReady: 'Ready',
    pillKitchen: 'Kitchen',
    pillInProgress: 'Active',
    pillRejected: 'Declined',
    orderRejectedTitle: 'Order declined · #{code}',
    orderRejectedReason: 'Reason: {reason}',
    orderRejectedNoReason: 'The restaurant could not accept your order at this time.',
    dismissBtn: 'Dismiss',
    // Chef AI
    chefSubtitle: 'Culinary assistant',
    chefTitle: 'AI Chef',
    chefSolo: '1 guest',
    chefSoloSub: 'Solo',
    chefCouple: 'Couple',
    chefCoupleSub: '2 guests',
    chefFamily: 'Family',
    chefFamilySub: '3 to 5',
    chefPrefLabel: 'Optional preference',
    chefPrefPlaceholder: 'Craving or preference (light, not spicy, steak, seafood…)',
    chefAskBtn: 'Get recommendation',
    chefAskAgainBtn: 'New recommendation',
    chefLoadingBtn: 'Preparing suggestion…',
    chefNoDishes: 'No dishes are available right now.',
    chefAddBtn: 'Add',
    chefAddComboBtn: 'Add selection · {total}',
    chefComboToast: 'Selection added to order ({count} items)',
    // Reservations
    resTitle: 'Reserve Table',
    resNameLabel: 'Full name',
    resPhoneLabel: 'Phone',
    resPartyLabel: 'Guests',
    resDateLabel: 'Date',
    resTimeLabel: 'Time',
    resNotesLabel: 'Notes (optional)',
    resNotesPlaceholder: 'Special occasion, terrace, high chair… (optional)',
    resSubmitBtn: 'Request reservation',
    resSubmittingBtn: 'Submitting reservation…',
    resSuccessLabel: 'Reservation received',
    resSuccessToast: 'Reservation submitted successfully',
    personSingular: 'guest',
    personPlural: 'guests',
    // AR Bottom Sheet
    arRotate360: 'Rotate 360°',
    arViewOnTable: 'View on my table (AR)',
    arAddPrice: 'Add · {price}',
    arNoDesc: 'Freshly prepared to order with seasonal house ingredients.',
    arDetailLabel: 'Dish details',
    arExploreBtn: 'Explore in 3D / AR',
    arAddBtn: 'Add',
    arScalePill: 'TRUE SCALE 3D',
    arLoadingModel: 'Loading 3D model',
    arAngleFront: 'Front',
    arAngleTop: 'Top',
    arAngleSide: 'Side',
    arAngleBack: 'Back',
    arDeviceHint: 'Open this menu in Chrome (Android with ARCore) or Safari (iPhone) to place on your table.',
    arFallbackPhoto: 'Showing dish photo; 3D model pending.',
    arLoadError: 'Could not load 3D model; showing photo instead.',
    arInitError: 'Could not initialize the 3D viewer.',
    // Footer credit & Exchange rate footer note
    footerCredit: 'Digital menu created by ',
    refRateNote: 'Ref. rate: ₡{rate} = $1 USD · Billing is processed in CRC.',
    closeLabel: 'Close',
    // Side note
    sideNoteEyebrow: 'PANEL 1',
    sideNoteTitle: 'Guest digital menu',
    sideNoteBullet1: 'Opens when scanning the table QR; orders stay linked to the table.',
    sideNoteBullet2: 'The 3D / AR tag opens a true-scale preview of the dish.',
    sideNoteBullet3: 'Call Waiter and Request Bill send live alerts to the Floor panel.',
    sideNoteBullet4: 'Orders arrive at Floor for approval and then move to Kitchen.',
    sideNoteBullet5: 'Logo, brand color, taxes and reservations are configured in Admin.',
  },
});

/**
 * Obtiene el idioma guardado (`es` por defecto).
 * @returns {'es' | 'en'}
 */
export function getLang() {
  try {
    const saved = window.localStorage?.getItem(LANG_STORAGE_KEY);
    if (saved === 'en' || saved === 'es') return saved;
  } catch {
    // Ignora restricciones de almacenamiento
  }
  return 'es';
}

/**
 * Persiste el idioma elegido (`es` o `en`).
 * @param {'es' | 'en'} lang
 * @returns {'es' | 'en'}
 */
export function setLang(lang) {
  const safe = lang === 'en' ? 'en' : 'es';
  try {
    window.localStorage?.setItem(LANG_STORAGE_KEY, safe);
  } catch {
    // Ignora
  }
  return safe;
}

/**
 * Traduce una clave con interpolación opcional `{var}`.
 * @param {string} key
 * @param {Record<string, string | number>} [params]
 * @param {'es' | 'en'} [lang]
 * @returns {string}
 */
export function t(key, params = {}, lang = getLang()) {
  const dict = DICTIONARY[lang] || DICTIONARY.es;
  let template = dict[key] ?? DICTIONARY.es[key] ?? key;
  for (const [k, v] of Object.entries(params)) {
    const safeVal =
      typeof v === 'number' && Number.isFinite(v) ? String(v) : cleanDisplayText(v);
    template = template.replace(new RegExp(`\\{${k}\\}`, 'g'), safeVal);
  }
  return template;
}

/**
 * Diccionario culinario ligero ES → EN para traducir descripciones de platillos
 * cuando `description_en` aún no ha sido personalizado en `/admin`.
 */
const CULINARY_PHRASES_ES_EN = [
  ['salsa de la casa', 'house sauce'],
  ['salsa de tomate', 'tomato sauce'],
  ['salsa blanca', 'white cream sauce'],
  ['salsa bbq', 'BBQ sauce'],
  ['salsa tártara', 'tartar sauce'],
  ['salsa tartara', 'tartar sauce'],
  ['salsa picante', 'spicy sauce'],
  ['salsa verde', 'green herb sauce'],
  ['salsa roja', 'red sauce'],
  ['salsa de ajo', 'garlic sauce'],
  ['salsa de hongos', 'mushroom sauce'],
  ['salsa de café', 'coffee reduction sauce'],
  ['salsa de cafe', 'coffee reduction sauce'],
  ['salsa criolla', 'creole sauce'],
  ['pico de gallo', 'fresh pico de gallo'],
  ['chile dulce', 'sweet bell pepper'],
  ['chile jalapeño', 'jalapeño pepper'],
  ['chile jalapeno', 'jalapeño pepper'],
  ['limón mandarina', 'mandarin lime'],
  ['limon mandarina', 'mandarin lime'],
  ['aceite de oliva', 'olive oil'],
  ['mantequilla de ajo', 'garlic butter'],
  ['queso parmesano', 'parmesan cheese'],
  ['queso mozzarella', 'mozzarella cheese'],
  ['queso cheddar', 'cheddar cheese'],
  ['queso crema', 'cream cheese'],
  ['queso fundido', 'melted cheese'],
  ['queso fresco', 'fresh white cheese'],
  ['queso suizo', 'Swiss cheese'],
  ['queso azul', 'blue cheese'],
  ['papas fritas', 'French fries'],
  ['papas a la francesa', 'French fries'],
  ['papas salteadas', 'sautéed potatoes'],
  ['puré de papa', 'mashed potatoes'],
  ['pure de papa', 'mashed potatoes'],
  ['arroz blanco', 'steamed white rice'],
  ['arroz con pollo', 'seasoned chicken rice'],
  ['frijoles negros', 'black beans'],
  ['frijoles molidos', 'refried beans'],
  ['plátano maduro', 'sweet fried plantain'],
  ['platano maduro', 'sweet fried plantain'],
  ['patacones', 'crispy fried plantains'],
  ['yuca frita', 'crispy fried cassava'],
  ['ensalada fresca', 'fresh garden salad'],
  ['ensalada verde', 'green salad'],
  ['vegetales salteados', 'sautéed vegetables'],
  ['vegetales a la parrilla', 'grilled vegetables'],
  ['vegetales asados', 'roasted vegetables'],
  ['a la parrilla', 'char-grilled'],
  ['a la plancha', 'griddle-seared'],
  ['a la brasa', 'wood-fire grilled'],
  ['al horno', 'oven-baked'],
  ['al ajillo', 'in garlic butter'],
  ['al vino blanco', 'in white wine sauce'],
  ['al vino tinto', 'in red wine reduction'],
  ['a la crema', 'in creamy sauce'],
  ['a la mantequilla', 'in butter sauce'],
  ['en salsa de', 'in sauce of'],
  ['acompañado de', 'served with'],
  ['acompanado de', 'served with'],
  ['acompañada de', 'served with'],
  ['acompanada de', 'served with'],
  ['servido con', 'served with'],
  ['servida con', 'served with'],
  ['preparado con', 'prepared with'],
  ['preparada con', 'prepared with'],
  ['relleno de', 'stuffed with'],
  ['rellena de', 'stuffed with'],
  ['cubierto de', 'topped with'],
  ['cubierta de', 'topped with'],
  ['bañado en', 'glazed with'],
  ['banado en', 'glazed with'],
  ['pechuga de pollo', 'chicken breast'],
  ['carne de res', 'beef'],
  ['lomo de res', 'beef tenderloin'],
  ['lomito de res', 'beef tenderloin'],
  ['costilla de cerdo', 'pork ribs'],
  ['costillas de cerdo', 'pork ribs'],
  ['chicharrón', 'crispy pork belly'],
  ['chicharron', 'crispy pork belly'],
  ['tocineta ahumada', 'smoked bacon'],
  ['tocineta crujiente', 'crispy bacon'],
  ['cebolla caramelizada', 'caramelized onion'],
  ['cebolla morada', 'red onion'],
  ['cebolla crispy', 'crispy onion'],
  ['tomate cherry', 'cherry tomatoes'],
  ['tomate fresco', 'fresh tomato'],
  ['lechuga fresca', 'crisp lettuce'],
  ['pan brioche', 'brioche bun'],
  ['pan artesanal', 'artisan bread'],
  ['pan de ajo', 'garlic bread'],
  ['pasta artesanal', 'artisan pasta'],
  ['masa artesanal', 'artisan dough'],
  ['hierbas frescas', 'fresh herbs'],
  ['frutos rojos', 'red berries'],
  ['helado de vainilla', 'vanilla ice cream'],
  ['chocolate oscuro', 'dark chocolate'],
  ['leche condensada', 'condensed milk'],
  ['agua con gas', 'sparkling water'],
  ['jugo natural', 'fresh natural juice'],
  ['vino tinto', 'red wine'],
  ['vino blanco', 'white wine'],
  ['cerveza artesanal', 'craft beer'],
  ['sin gluten', 'gluten-free'],
  ['para compartir', 'to share'],
  ['de la casa', 'house-made'],
  ['al momento', 'freshly made to order'],
];

const CULINARY_WORDS_ES_EN = Object.freeze({
  con: 'with',
  sin: 'without',
  de: 'of',
  del: 'of the',
  en: 'in',
  y: 'and',
  o: 'or',
  sobre: 'over',
  fresco: 'fresh',
  fresca: 'fresh',
  frescos: 'fresh',
  frescas: 'fresh',
  crujiente: 'crispy',
  crujientes: 'crispy',
  cremoso: 'creamy',
  cremosa: 'creamy',
  ahumado: 'smoked',
  ahumada: 'smoked',
  asado: 'roasted',
  asada: 'roasted',
  salteado: 'sautéed',
  salteada: 'sautéed',
  salteados: 'sautéed',
  glaseado: 'glazed',
  glaseada: 'glazed',
  empanizado: 'breaded',
  empanizada: 'breaded',
  gratinado: 'gratinated',
  gratinada: 'gratinated',
  artesanal: 'artisan',
  casero: 'homemade',
  casera: 'homemade',
  picante: 'spicy',
  dulce: 'sweet',
  suave: 'tender',
  jugoso: 'juicy',
  jugosa: 'juicy',
  pollo: 'chicken',
  res: 'beef',
  carne: 'beef',
  cerdo: 'pork',
  pescado: 'fish',
  corvina: 'sea bass',
  atun: 'tuna',
  atún: 'tuna',
  salmon: 'salmon',
  salmón: 'salmon',
  camaron: 'shrimp',
  camarón: 'shrimp',
  camarones: 'shrimp',
  pulpo: 'octopus',
  calamar: 'calamari',
  calamares: 'calamari',
  mariscos: 'seafood',
  tocineta: 'bacon',
  jamon: 'ham',
  jamón: 'ham',
  chorizo: 'chorizo',
  huevo: 'egg',
  huevos: 'eggs',
  queso: 'cheese',
  aguacate: 'avocado',
  tomate: 'tomato',
  tomates: 'tomatoes',
  cebolla: 'onion',
  ajo: 'garlic',
  culantro: 'cilantro',
  cilantro: 'cilantro',
  albahaca: 'basil',
  perejil: 'parsley',
  romero: 'rosemary',
  oregano: 'oregano',
  orégano: 'oregano',
  hongos: 'mushrooms',
  champinones: 'mushrooms',
  champiñones: 'mushrooms',
  espinaca: 'spinach',
  lechuga: 'lettuce',
  pepino: 'cucumber',
  zanahoria: 'carrot',
  camote: 'sweet potato',
  papa: 'potato',
  papas: 'potatoes',
  arroz: 'rice',
  frijoles: 'beans',
  maiz: 'corn',
  maíz: 'corn',
  tortilla: 'tortilla',
  tortillas: 'tortillas',
  pan: 'bread',
  salsa: 'sauce',
  mayonesa: 'mayo',
  mostaza: 'mustard',
  miel: 'honey',
  limon: 'lime',
  limón: 'lime',
  naranja: 'orange',
  pina: 'pineapple',
  piña: 'pineapple',
  mango: 'mango',
  fresa: 'strawberry',
  fresas: 'strawberries',
  maracuya: 'passion fruit',
  maracuyá: 'passion fruit',
  hierbabuena: 'fresh mint',
  menta: 'mint',
  jengibre: 'ginger',
  ajonjoli: 'sesame seeds',
  ajonjolí: 'sesame seeds',
  nueces: 'walnuts',
  almendras: 'almonds',
  crema: 'cream',
  mantequilla: 'butter',
  aceitunas: 'olives',
  pepinillos: 'pickles',
  jalapeno: 'jalapeño',
  jalapeño: 'jalapeño',
  chipotle: 'chipotle',
  ingredientes: 'ingredients',
  especias: 'spices',
  hierbas: 'herbs',
  ensalada: 'salad',
  sopa: 'soup',
  caldo: 'broth',
  postre: 'dessert',
  helado: 'ice cream',
  cafe: 'coffee',
  café: 'coffee',
  vainilla: 'vanilla',
  canela: 'cinnamon',
  caramelo: 'caramel',
});

/**
 * Traduce automáticamente una descripción culinaria de español a inglés.
 * Usado como fallback inmediato cuando `description_en` aún está vacío y como
 * asistente de 1 clic en el editor de platillos de `/admin`.
 * @param {string} rawText
 * @returns {string}
 */
export function translateDishDescriptionToEn(rawText) {
  const clean = cleanDisplayText(rawText);
  if (!clean) return '';

  let result = clean;

  // 1. Reemplazo de frases compuestas (insensible a mayúsculas)
  for (const [esPhrase, enPhrase] of CULINARY_PHRASES_ES_EN) {
    const escaped = esPhrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'giu');
    result = result.replace(regex, enPhrase);
  }

  // 2. Reemplazo palabra por palabra respetando puntuación y saltos de línea
  result = result.replace(/[\p{L}]+/gu, (token) => {
    const lower = token.toLowerCase();
    const mapped = CULINARY_WORDS_ES_EN[lower];
    if (!mapped) return token;
    if (token[0] === token[0].toUpperCase() && token.slice(1) === token.slice(1).toLowerCase()) {
      return mapped.charAt(0).toUpperCase() + mapped.slice(1);
    }
    return mapped;
  });

  // Capitalizar primera letra
  return result.charAt(0).toUpperCase() + result.slice(1);
}

/**
 * Traduce nombres de categorías comunes al inglés cuando `lang === 'en'`.
 * @param {string} categoryName
 * @param {'es' | 'en'} [lang]
 */
export function translateCategoryName(categoryName, lang = getLang()) {
  const clean = cleanDisplayText(categoryName);
  if (lang !== 'en') return clean;
  const matched = CATEGORY_EN_MAP[clean.toLowerCase()];
  return matched || clean;
}

/**
 * Devuelve nombre y descripción localizados del platillo:
 * - El nombre del platillo se mantiene igual (identidad gastronómica).
 * - En `en`, la descripción usa `description_en` si existe, o traduce
 *   automáticamente la descripción al inglés con el diccionario culinario.
 * @param {any} product
 * @param {'es' | 'en'} [lang]
 */
export function getLocalizedDish(product, lang = getLang()) {
  const dishName = cleanDisplayText(product?.name);
  const baseDesc = cleanDisplayText(product?.description);

  if (lang === 'en') {
    const customEnDesc = cleanDisplayText(product?.description_en);
    return {
      name: dishName,
      description: customEnDesc || translateDishDescriptionToEn(baseDesc),
    };
  }

  return {
    name: dishName,
    description: baseDesc,
  };
}

/**
 * Formatea precios para el comensal:
 * - En `es` (o si la moneda base ya es USD): usa la moneda base (`₡12 500`).
 * - En `en` cuando la moneda base es `CRC`: convierte automáticamente a USD (`$12.50`)
 *   usando `restaurant.exchange_rate_usd` (defecto 510).
 *
 * @param {number} amountBase
 * @param {any} restaurant
 * @param {'es' | 'en'} [lang]
 * @returns {string}
 */
export function formatMenuPrice(amountBase, restaurant, lang = getLang()) {
  const baseCurrency = String(restaurant?.currency || 'CRC').toUpperCase();
  const numeric = Number.isFinite(Number(amountBase)) ? Number(amountBase) : 0;

  if (lang === 'en' && baseCurrency === 'CRC') {
    const { exchangeRateUsd } = resolveTaxConfig(restaurant);
    const usd = numeric / exchangeRateUsd;
    return `$${usd.toFixed(2)}`;
  }

  return formatColonPrice(numeric, baseCurrency);
}
