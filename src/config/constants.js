/**
 * =============================================================================
 * MENU3D · CONSTANTES DEL SISTEMA
 * Capa: Configuración (src/config/constants.js)
 *
 * Centraliza límites de seguridad, firmas binarias (Magic Bytes), nombres de
 * buckets, roles y valores por defecto para que ninguna regla de negocio use
 * números mágicos dispersos.
 * =============================================================================
 */

// Fotografías reales descargadas desde Wikimedia Commons para la vitrina
// comercial. No son imágenes generadas por IA. Al servirse localmente, el
// conversor 3D puede procesarlas también en Netlify sin depender de CORS.
const DEMO_FOOD_PHOTOS = Object.freeze({
  chifrijo: '/photos/chifrijo.jpg',
  casado: '/photos/casado-tico.jpg',
  pizza: '/photos/pizza-pepperoni.jpg',
  pizzaWhite: '/photos/pizza-margarita.jpg',
  burger: '/photos/hamburguesa.jpg',
  burgerPremium: '/photos/hamburguesa-queso.jpg',
});

// Modelo 3D real de pizza para demostrar giro, zoom y WebAR en la vitrina.
// El asset se sirve desde /public/models y tiene licencia CC0.
const DEMO_3D_ASSETS = Object.freeze({
  pizza: '/models/ferretto-pizza-demo.glb',
  pizzaIos: '/models/ferretto-pizza-demo.usdz',
  burger: '/models/ferretto-burger-grab3d.glb',
  burgerIos: '/models/ferretto-burger-demo.usdz',
});

export const ROLES = Object.freeze({
  SUPERADMIN: 'superadmin',
  RESTAURANT_ADMIN: 'restaurant_admin',
  SALON: 'salon',
  KITCHEN: 'kitchen',
  TAKEAWAY: 'takeaway',
});

export const INTERNAL_AUTH_DOMAIN = 'menu3d.internal';

export const ROLE_LABELS = Object.freeze({
  [ROLES.SUPERADMIN]: 'SuperAdmin',
  [ROLES.RESTAURANT_ADMIN]: 'Administrador',
  [ROLES.SALON]: 'Mesero / Salón',
  [ROLES.KITCHEN]: 'Cocina KDS',
  [ROLES.TAKEAWAY]: 'Pedidos Casa',
});

export const STAFF_ROLE_OPTIONS = Object.freeze([
  { value: ROLES.SALON, label: 'Mesero / Salón', route: '/salon' },
  { value: ROLES.KITCHEN, label: 'Cocina KDS', route: '/cocina' },
  { value: ROLES.TAKEAWAY, label: 'Pedidos Casa', route: '/pedidos-casa' },
]);

export const STORAGE_BUCKETS = Object.freeze({
  MODELS: 'menu-models',
  IMAGES: 'menu-images',
});

export const FILE_LIMITS = Object.freeze({
  /** Límite estricto de 5 MB para modelos .glb y .usdz (rendimiento móvil 4G/5G) */
  MAX_MODEL_BYTES: 5 * 1024 * 1024, // 5,242,880 bytes
  MIN_MODEL_BYTES: 128,
  /** Límite estricto de 2 MB para fotografías 2D en formato WebP */
  MAX_IMAGE_BYTES: 2 * 1024 * 1024, // 2,097,152 bytes
  MIN_IMAGE_BYTES: 64,
});

export const MAGIC_BYTES = Object.freeze({
  /**
   * Cabecera binaria glTF 2.0 (.glb):
   * Bytes 0..3: 'glTF' en ASCII -> 0x46546C67 en Little-Endian (uint32)
   * Bytes 4..7: versión 2 -> 0x00000002 en Little-Endian
   * Bytes 12..15: primer chunk debe ser JSON ('JSON' -> 0x4E4F534A)
   */
  GLB_MAGIC_LE: 0x46546c67,
  GLB_VERSION_2: 2,
  GLB_CHUNK_JSON_LE: 0x4e4f534a,

  /**
   * Cabecera binaria USDZ (.usdz es un archivo ZIP sin comprimir, alineado a 64 bytes):
   * Bytes 0..3: 'PK\x03\x04' -> 0x04034B50 en Little-Endian
   */
  USDZ_ZIP_MAGIC_LE: 0x04034b50,

  /**
   * Cabecera binaria WebP (.webp):
   * Bytes 0..3: 'RIFF' (0x52494646 Big-Endian)
   * Bytes 8..11: 'WEBP' (0x57454250 Big-Endian)
   */
  WEBP_RIFF_BE: 0x52494646,
  WEBP_FOURCC_BE: 0x57454250,
});

export const DEFAULT_THEME = Object.freeze({
  primaryColor: '#235328',
  bgColor: '#F3F6F3',
  textColor: '#18261A',
  currency: 'CRC',
});

export const SUPPORTED_CURRENCIES = Object.freeze([
  { code: 'CRC', symbol: '₡', label: 'Colones de Costa Rica (₡ CRC)', locale: 'es-CR' },
  { code: 'USD', symbol: '$', label: 'Dólares ($ USD)', locale: 'en-US' },
  { code: 'MXN', symbol: '$', label: 'Pesos Mexicanos ($ MXN)', locale: 'es-MX' },
  { code: 'EUR', symbol: '€', label: 'Euros (€ EUR)', locale: 'es-ES' },
  { code: 'COP', symbol: '$', label: 'Pesos Colombianos ($ COP)', locale: 'es-CO' },
  { code: 'GTQ', symbol: 'Q', label: 'Quetzales de Guatemala (Q GTQ)', locale: 'es-GT' },
]);

export const RESERVED_SLUGS = Object.freeze(
  new Set([
    'admin',
    'super',
    'superadmin',
    'salon',
    'pedidos-casa',
    'cocina',
    'api',
    'login',
    'auth',
    'www',
    'app',
    'static',
    'assets',
  ])
);

/**
 * Restaurante de demostración interactiva cuando se abre la raíz sin ?r=slug
 * o cuando el desarrollador desea probar el visor 3D / AR de inmediato.
 */
export const DEMO_RESTAURANT_MENU = Object.freeze({
  isDemo: true,
  restaurant: {
    id: '00000000-0000-4000-8000-000000000001',
    slug: 'ferrettos-rest',
    name: "Ferretto's Rest",
    logo_url: null,
    primary_color: '#235328',
    bg_color: '#F3F6F3',
    text_color: '#18261A',
    currency: 'CRC',
    table_count: 8,
    reservations_enabled: true,
    sinpe_phone: '8888-0000',
    description: 'Cocina artesanal contemporánea con carta interactiva en 3D y Realidad Aumentada.',
  },
  categories: [
    { id: '00000000-0000-4000-8000-000000000101', name: 'Entradas para compartir', display_order: 1, products: [
      { id: '00000000-0000-4000-8000-000000001001', name: 'Burrata Ferretto', description: 'Burrata cremosa, tomates heirloom, aceite de albahaca y pan de masa madre tostado.', price: 185, image_2d_url: null, model_glb_url: null, model_usdz_url: null, is_signature: false },
      { id: '00000000-0000-4000-8000-000000001002', name: 'Chifrijo Ferretto', description: 'Arroz, frijoles, chicharrón, pico de gallo, aguacate y tortillas crujientes. Un clásico costarricense para compartir.', price: 220, image_2d_url: DEMO_FOOD_PHOTOS.chifrijo, model_glb_url: null, model_usdz_url: null, is_signature: false },
      { id: '00000000-0000-4000-8000-000000001003', name: 'Croquetas de Jamón Ibérico', description: 'Croquetas doradas, jamón ibérico, bechamel de manchego y alioli de limón.', price: 165, image_2d_url: null, model_glb_url: null, model_usdz_url: null, is_signature: false },
      { id: '00000000-0000-4000-8000-000000001004', name: 'Casado Tico de la Casa', description: 'Arroz, frijoles, plátano maduro, ensalada fresca, huevo y proteína a elegir.', price: 235, image_2d_url: DEMO_FOOD_PHOTOS.casado, model_glb_url: null, model_usdz_url: null, is_signature: false },
    ] },
    { id: '00000000-0000-4000-8000-000000000102', name: 'Pasta artesanal', display_order: 2, products: [
      { id: '00000000-0000-4000-8000-000000001005', name: 'Pizza Ferretto de Pepperoni', description: 'Masa artesanal, salsa de tomate, mozzarella, pepperoni y albahaca fresca.', price: 285, image_2d_url: DEMO_FOOD_PHOTOS.pizza, model_glb_url: DEMO_3D_ASSETS.pizza, model_usdz_url: DEMO_3D_ASSETS.pizzaIos, is_signature: true },
      { id: '00000000-0000-4000-8000-000000001006', name: 'Pizza Margherita al Horno', description: 'Masa de fermentación lenta, tomate, mozzarella, aceite de oliva y albahaca.', price: 245, image_2d_url: DEMO_FOOD_PHOTOS.pizzaWhite, model_glb_url: DEMO_3D_ASSETS.pizza, model_usdz_url: DEMO_3D_ASSETS.pizzaIos, is_signature: true },
      { id: '00000000-0000-4000-8000-000000001007', name: 'Pappardelle al Ragú de Cordero', description: 'Pasta ancha, ragú cocinado lentamente, vino tinto, romero y pecorino.', price: 275, image_2d_url: null, model_glb_url: null, model_usdz_url: null, is_signature: false },
      { id: '00000000-0000-4000-8000-000000001008', name: 'Pizza de Jamón y Hongos', description: 'Masa artesanal, mozzarella, jamón, hongos salteados y orégano.', price: 295, image_2d_url: DEMO_FOOD_PHOTOS.pizza, model_glb_url: DEMO_3D_ASSETS.pizza, model_usdz_url: DEMO_3D_ASSETS.pizzaIos, is_signature: true },
    ] },
    { id: '00000000-0000-4000-8000-000000000103', name: 'Cocina de fuego', display_order: 3, products: [
      { id: '00000000-0000-4000-8000-000000001009', name: 'Bife Wagyu, Salsa de Café', description: 'Corte premium a la brasa, puré de papa ahumada, salsa de café y vegetales de temporada.', price: 495, image_2d_url: null, model_glb_url: null, model_usdz_url: null, is_signature: false },
      { id: '00000000-0000-4000-8000-000000001010', name: 'Hamburguesa Ferretto Clásica', description: 'Carne de res, queso, lechuga, tomate, cebolla y papas crujientes.', price: 250, image_2d_url: DEMO_FOOD_PHOTOS.burger, model_glb_url: DEMO_3D_ASSETS.burger, model_usdz_url: DEMO_3D_ASSETS.burgerIos, is_signature: true },
      { id: '00000000-0000-4000-8000-000000001011', name: 'Pollo de Granja al Limón', description: 'Pollo rostizado, limón confitado, papas al romero y jugo natural de cocción.', price: 265, image_2d_url: null, model_glb_url: null, model_usdz_url: null, is_signature: false },
      { id: '00000000-0000-4000-8000-000000001012', name: 'Hamburguesa Doble Queso', description: 'Doble carne, doble queso, pepinillos, cebolla caramelizada y salsa de la casa.', price: 295, image_2d_url: DEMO_FOOD_PHOTOS.burgerPremium, model_glb_url: DEMO_3D_ASSETS.burger, model_usdz_url: DEMO_3D_ASSETS.burgerIos, is_signature: true },
    ] },
    { id: '00000000-0000-4000-8000-000000000104', name: 'Vegetales y ensaladas', display_order: 4, products: [
      { id: '00000000-0000-4000-8000-000000001013', name: 'Ensalada de Higos y Queso Azul', description: 'Higos frescos, hojas tiernas, queso azul, nuez pecana y vinagreta de miel.', price: 185, image_2d_url: null, model_glb_url: null, model_usdz_url: null, is_signature: false },
      { id: '00000000-0000-4000-8000-000000001014', name: 'Coliflor Rostizada', description: 'Coliflor al fuego, tahini de limón, granada, hierbas frescas y zaatar.', price: 175, image_2d_url: null, model_glb_url: null, model_usdz_url: null, is_signature: false },
      { id: '00000000-0000-4000-8000-000000001015', name: 'Gallo Pinto Ferretto', description: 'Arroz y frijoles salteados, huevo, natilla, plátano maduro y tortillas.', price: 185, image_2d_url: DEMO_FOOD_PHOTOS.casado, model_glb_url: null, model_usdz_url: null, is_signature: false },
    ] },
    { id: '00000000-0000-4000-8000-000000000105', name: 'Postres de la casa', display_order: 5, products: [
      { id: '00000000-0000-4000-8000-000000001016', name: 'Esfera de Chocolate 78%', description: 'Chocolate oscuro, praliné de avellana, caramelo salado y helado de vainilla.', price: 165, image_2d_url: null, model_glb_url: null, model_usdz_url: null, is_signature: false },
      { id: '00000000-0000-4000-8000-000000001017', name: 'Tiramisú Ferretto', description: 'Mascarpone, espresso, cacao amargo y bizcocho de vainilla.', price: 145, image_2d_url: null, model_glb_url: null, model_usdz_url: null, is_signature: false },
      { id: '00000000-0000-4000-8000-000000001018', name: 'Panna Cotta de Vainilla', description: 'Panna cotta de vainilla, frutos rojos, albahaca dulce y crumble de almendra.', price: 135, image_2d_url: null, model_glb_url: null, model_usdz_url: null, is_signature: false },
    ] },
    { id: '00000000-0000-4000-8000-000000000106', name: 'Bar y mixología', display_order: 6, products: [
      { id: '00000000-0000-4000-8000-000000001019', name: 'Negroni de Higo', description: 'Gin, vermut rojo, bitter italiano, higo caramelizado y piel de naranja.', price: 170, image_2d_url: null, model_glb_url: null, model_usdz_url: null, is_signature: false },
      { id: '00000000-0000-4000-8000-000000001020', name: 'Spritz de Toronja Rosa', description: 'Aperitivo italiano, toronja rosa, prosecco y romero fresco.', price: 155, image_2d_url: null, model_glb_url: null, model_usdz_url: null, is_signature: false },
      { id: '00000000-0000-4000-8000-000000001021', name: 'Café de Olla Ferretto', description: 'Espresso, piloncillo, canela, naranja y espuma de leche.', price: 95, image_2d_url: null, model_glb_url: null, model_usdz_url: null, is_signature: false },
    ] },
  ],
});

