<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/akribe-logo-white.svg">
    <img src="public/brand/akribe-logo.svg" alt="Akribe" width="280">
  </picture>
</p>

<p align="center"><strong>IA para segurança de contratos inteligentes.</strong><br>Detecta. Explica. Corrige. Reverifica.</p>

<p align="center">
  <a href="https://marcoslacaille.github.io/akribe/"><strong>▶ Abrir a plataforma</strong></a>
</p>

---

## O que é

A Akribe encontra a vulnerabilidade num contrato Solidity, explica a causa, propõe a correção e só aceita essa correção depois de **rodar o mesmo ataque de novo e provar que ele não funciona mais**. No fim, um auditor humano aprova ou rejeita, e sai um laudo com a evidência.

A visão do produto é uma IA que monitora os contratos e corrige o que encontrar. A versão publicada aqui é uma **demonstração**: roda inteira no navegador, numa blockchain simulada, sem servidor, sem cadastro e sem chave de API. O dinheiro é de mentira; o ataque e as checagens são reais.

## Como usar

1. Abra a [plataforma](https://marcoslacaille.github.io/akribe/#/plataforma).
2. Escolha o **motor**:
   - **Simulação**: mostra três propostas de correção chegando. Duas ruins são barradas e só a certa passa.
   - **Análise local**: detector e correções automáticas. Funciona com qualquer contrato.
3. Escolha o **contrato** nas abas acima do editor:
   - **Banco DAO**: reentrância (SWC-107). O atacante saca de novo antes de o banco debitar o saldo.
   - **Carteira**: autorização por `tx.origin` (SWC-115). Um golpista faz a dona chamar um contrato malicioso.
   - **Cofre**: controle de acesso ausente (SWC-105). Qualquer um consegue virar dono.
   - **Meu contrato**: cole o seu (Solidity 0.8.x, um arquivo só, sem `import`).
4. Clique em **Analisar** e acompanhe os passos acendendo:

| Passo | O que acontece |
|---|---|
| **Detectar** | Aponta a falha, a gravidade e as linhas no editor. |
| **Explicar** | Causa, ataque passo a passo e estratégia de correção, em português. |
| **Corrigir** | Propõe a correção e mostra o diff (o que sai e o que entra). |
| **Reverificar** | Passa a correção por quatro checagens. Se uma falhar, o motivo volta como feedback e vem outra tentativa, até três. |
| **Laudo** | Selo "Reverificado" só se tudo passou. O auditor registra nome e decisão, e o laudo sai em HTML e JSON. |

### As quatro checagens

- **Compila**: o código corrigido precisa compilar (solc 0.8.26).
- **Redetecção**: o detector roda de novo e a falha não pode aparecer.
- **Ataque**: o mesmo ataque é executado contra o contrato corrigido e precisa falhar, com o saldo da vítima intacto.
- **Regressão**: quem usa o contrato do jeito certo continua conseguindo depositar, sacar e transferir.

Uma verificação que só compila e roda o detector aceitaria correções que escondem a falha sem resolvê-la. A Akribe reexecuta o ataque e pega esse caso.

O ataque e a regressão vêm prontos nos três contratos de exemplo. Em **Meu contrato**, a plataforma detecta, explica e corrige, e a reverificação usa compilação e redetecção; o laudo informa que a cobertura foi parcial.

### Modo apresentação

O interruptor ao lado de **Analisar** aumenta as letras e deixa o ritmo mais lento. **Enter** analisa e **Espaço** pausa ou continua.

## Rodar no seu computador

Precisa de [Node.js](https://nodejs.org/) 22.12 ou mais novo.

```bash
npm install      # instala e copia o compilador Solidity para public/solc
npm run dev      # abre em http://localhost:5173
```

Outros comandos:

```bash
npm test         # testes
npm run build    # gera a versão de produção em dist/
npm run preview  # serve a versão de produção em http://localhost:4173 (funciona sem internet)
```

Cada push na branch `main` publica o site no GitHub Pages pelo workflow em `.github/workflows/deploy.yml`.

## Tecnologia

React e TypeScript com Vite. O compilador Solidity (solc-js) roda num Web Worker, e a blockchain simulada usa a EVM do EthereumJS, tudo dentro do navegador.

## Licença

[MIT](LICENSE)
