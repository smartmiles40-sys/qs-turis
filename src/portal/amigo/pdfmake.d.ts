// Tipos mínimos do pdfmake 0.2 (o pacote não traz .d.ts e o QS não usa @types/pdfmake).
declare module "pdfmake/build/pdfmake" {
  type Doc = Record<string, unknown>;
  type Pdf = { getBlob(cb: (b: Blob) => void): void };
  const pdfMake: { vfs?: unknown; addVirtualFileSystem?: (vfs: unknown) => void; createPdf(doc: Doc): Pdf };
  export default pdfMake;
}
declare module "pdfmake/build/vfs_fonts" {
  const vfs: Record<string, string> & { pdfMake?: { vfs: Record<string, string> }; vfs?: Record<string, string> };
  export default vfs;
}
