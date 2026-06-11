/// <reference types="vite/client" />

// Allows `import './foo.css'` side-effect imports without TS errors.
// Required because tsconfig has noUncheckedSideEffectImports: true.
declare module '*.css' {}