// src/reporteTi/captura.ts
// -----------------------------------------------------------------------------
// O print da tela (Etapa 1 do "Reportar para o TI"). O navegador não deixa um
// site fotografar a tela sem pedir permissão, então o QS "redesenha" a própria
// página numa imagem (modern-screenshot). Só o que está visível, com um círculo
// vermelho onde a pessoa clicou com o botão direito.
// Carregado só quando alguém reporta (import dinâmico): não pesa no QS.
// -----------------------------------------------------------------------------

/** Elementos do próprio reporte ficam fora do print. */
export const ATRIBUTO_FORA_DO_PRINT = "data-fora-do-print";

export async function tirarPrint(clique: { x: number; y: number } | null): Promise<Blob | null> {
  try {
    const { domToCanvas } = await import("modern-screenshot");
    const raiz = document.documentElement;
    const w = window.innerWidth, h = window.innerHeight;
    const escala = Math.min(window.devicePixelRatio || 1, 1.5);
    const fundo = getComputedStyle(document.body).backgroundColor || "#ffffff";
    // Página rolada: fotografa até onde a pessoa está e recorta só o que ela via.
    // (Deslocar com transform deixava o print preto — testado 09/12.)
    const sy = Math.min(Math.max(0, Math.round(window.scrollY)), 6000);
    const inteiro = await domToCanvas(raiz, {
      width: w,
      height: h + sy,
      scale: escala,
      backgroundColor: fundo,
      filter: (n) => !(n instanceof Element && n.hasAttribute(ATRIBUTO_FORA_DO_PRINT)),
      timeout: 8000,
    });
    let canvas = inteiro;
    if (sy > 0) {
      canvas = document.createElement("canvas");
      canvas.width = Math.round(w * escala);
      canvas.height = Math.round(h * escala);
      canvas.getContext("2d")?.drawImage(inteiro, 0, -Math.round(sy * escala));
    }
    if (clique) {
      const ctx = canvas.getContext("2d");
      if (ctx) {
        const k = canvas.width / w;
        ctx.strokeStyle = "#E5484D";
        ctx.lineWidth = 4 * k;
        ctx.beginPath();
        ctx.arc(clique.x * k, clique.y * k, 22 * k, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    return await new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), "image/jpeg", 0.82));
  } catch (e) {
    console.warn("[reporte-ti] print falhou", e);
    return null;
  }
}
