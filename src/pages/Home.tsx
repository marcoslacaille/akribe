/** #/ — entrada do app. */
import { useEffect } from 'react';
import type { ExploitResult } from '../ui/core';
import { AttackRow } from '../ui/components/AttackPanel';
import { Icon, type IconName } from '../ui/components/Icon';
import { Logo, Mark } from '../ui/components/Logo';
import { Link } from '../ui/router';

const DEMO_ORIGINAL: ExploitResult = {
  target: 'original',
  succeeded: true,
  reverted: false,
  victim: 'BancoDAO',
  victimBalanceBeforeEth: 30,
  victimBalanceAfterEth: 0,
  attackerProfitEth: 30,
  log: [],
};
const DEMO_PATCHED: ExploitResult = { ...DEMO_ORIGINAL, target: 'patched', succeeded: false, reverted: true, victimBalanceAfterEth: 30, attackerProfitEth: 0 };

const STEPS: { n: string; t: string; d: string; icon: IconName }[] = [
  { n: '1', t: 'Detectar', d: 'Acha a falha e a linha.', icon: 'search' },
  { n: '2', t: 'Explicar', d: 'Causa e ataque, em português.', icon: 'book' },
  { n: '3', t: 'Corrigir', d: 'Patch mínimo, mesma interface.', icon: 'wrench' },
  { n: '4', t: 'Reverificar', d: 'Reexecuta o ataque no corrigido.', icon: 'shield' },
];

export function HomePage() {
  useEffect(() => {
    document.title = 'Akribe — Detecta. Explica. Corrige. Reverifica.';
  }, []);

  return (
    <div className="home">
      <section className="hero">
        <div className="hero-bg" aria-hidden="true" />
        <div className="container hero-grid">
          <div className="hero-copy">
            <div className="hero-logo">
              <Logo height={46} dark />
            </div>
            <p className="hero-eyebrow">IA para segurança de contratos inteligentes</p>
            <h1>
              Detecta. Explica. Corrige. <span className="hero-accent">Reverifica.</span>
            </h1>
            <p className="hero-lead">Cole seu contrato Solidity. A Akribe acha a falha, corrige e prova que o ataque não funciona mais.</p>
            <div className="hero-ctas">
              <Link to="/plataforma" className="btn btn-teal-on-dark btn-lg">
                Abrir a plataforma <Icon name="arrow-right" size={18} />
              </Link>
            </div>
            <ul className="hero-points">
              <li>
                <Icon name="monitor" size={16} /> Roda no navegador
              </li>
              <li>
                <Icon name="lock" size={16} /> Sem servidor
              </li>
              <li>
                <Icon name="file" size={16} /> Laudo com evidência
              </li>
            </ul>
          </div>
          <div className="hero-proof" aria-label="Exemplo de reverificação no cenário Banco DAO">
            <div className="proof-card">
              <div className="proof-head">
                <span className="mono small">BancoDAO.sol</span>
                <span className="chip chip-red">Reentrância · SWC-107</span>
              </div>
              <ol className="proof-ladder" aria-label="Escada concluída">
                {STEPS.map((s, i) => (
                  <li key={s.t} style={{ ['--i' as string]: i }}>
                    <span className="pl-dot">
                      <Icon name="check" size={12} strokeWidth={3.2} />
                    </span>
                    {s.t}
                  </li>
                ))}
              </ol>
              <div className="proof-attack">
                <div className="label">O mesmo ataque, antes e depois</div>
                <AttackRow label="Original" result={DEMO_ORIGINAL} />
                <AttackRow label="Corrigido" result={DEMO_PATCHED} />
              </div>
              <div className="proof-seal">
                <span className="ps-ring">
                  <Icon name="check" size={26} strokeWidth={3.4} />
                </span>
                <div>
                  <strong>Reverificado</strong>
                  <span>4 de 4 oráculos · aguardando auditor</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="section" id="como-funciona">
        <div className="container">
          <ol className="flow">
            {STEPS.map((s) => (
              <li key={s.n} className={`flow-step${s.n === '4' ? ' flow-step-key' : ''}`}>
                <span className="flow-num">{s.n}</span>
                <span className="flow-ico">
                  <Icon name={s.icon} size={20} />
                </span>
                <h3>{s.t}</h3>
                <p>{s.d}</p>
              </li>
            ))}
            <li className="flow-step flow-step-seal">
              <span className="flow-seal">
                <Mark size={30} dark />
              </span>
              <h3>Laudo</h3>
              <p>Selo só se tudo passar; um auditor aprova.</p>
            </li>
          </ol>
        </div>
      </section>
    </div>
  );
}
