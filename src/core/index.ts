/**
 * API pública do núcleo da Akribe, consumida pela interface.
 * O compilador para Node (`createNodeCompiler`) fica em `./compiler/node` e não é exportado aqui,
 * para não entrar no bundle do navegador.
 */
export type * from './types';
export { listScenarios, getScenario } from './scenarios';
export { runPipeline } from './pipeline';
export { replayEvents } from './replay';
export { renderReportHtml, applyReview } from './report';
export { createBrowserCompiler } from './compiler/browser';
