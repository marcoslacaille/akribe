// O pacote `solc` (solc-js) não publica tipos; declaramos só o que o compilador Node usa.
declare module 'solc' {
  const solc: {
    compile(input: string): string;
    version(): string;
  };
  export default solc;
}
