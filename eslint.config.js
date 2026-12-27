// Configuración de ESLint (flat config, ESLint 9+).
// Objetivo: cazar errores reales (variables sin declarar, == accidentales, etc.)
// sin pelear con el estilo del proyecto. Ejecuta: npm run lint
module.exports = [
  {
    files: ["js/**/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "script",
      globals: {
        // Navegador
        window: "readonly", document: "readonly", localStorage: "readonly",
        fetch: "readonly", URL: "readonly", URLSearchParams: "readonly",
        setTimeout: "readonly", setInterval: "readonly", clearTimeout: "readonly",
        clearInterval: "readonly", requestAnimationFrame: "readonly",
        console: "readonly", navigator: "readonly", location: "readonly",
        Blob: "readonly", FileReader: "readonly", atob: "readonly", btoa: "readonly",
        TextEncoder: "readonly", TextDecoder: "readonly", crypto: "readonly",
        getComputedStyle: "readonly", matchMedia: "readonly", Image: "readonly",
        // Analítica y librerías externas (cargadas por CDN)
        gtag: "readonly", Chart: "readonly",
        // Node (para puros.js, que exporta en ambos entornos)
        module: "writable", globalThis: "readonly"
      }
    },
    rules: {
      "no-undef": "error",
      "no-unused-vars": ["warn", { args: "none", varsIgnorePattern: "^_" }],
      "eqeqeq": ["warn", "smart"],
      "no-var": "warn",
      "no-redeclare": "error",
      "no-dupe-keys": "error",
      "no-constant-condition": ["error", { checkLoops: false }]
    }
  }
];
