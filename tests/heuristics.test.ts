import { describe, expect, it } from 'vitest';
import { detectHeuristic } from '../src/core/detect/heuristics';
import { repairWithTemplates } from '../src/core/repair/templates';
import { getScenario } from '../src/core/scenarios';

const wrap = (body: string) => `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract Exemplo {
    address public owner;
    mapping(address => uint256) public credits;
    uint256 public deadline;

    constructor() {
        owner = msg.sender;
    }

${body}
}
`;

describe('detector heurístico', () => {
  it('não acusa um contrato seguro', () => {
    const safe = wrap(`    function claim() external {
        uint256 amount = credits[msg.sender];
        credits[msg.sender] = 0;
        (bool ok, ) = msg.sender.call{value: amount}("");
        require(ok, "falha");
    }`);
    expect(detectHeuristic(safe)).toEqual([]);
  });

  it('acusa retorno de call ignorado (SWC-104) e o template passa a verificá-lo', () => {
    const src = wrap(`    function refund(address payable to) external {
        require(msg.sender == owner, "apenas o dono");
        to.call{value: 1 ether}("");
    }`);
    const findings = detectHeuristic(src);
    expect(findings.map((f) => f.swcId)).toEqual(['SWC-104']);
    expect(findings[0]).toMatchObject({ severity: 'medium', functionName: 'refund', lineStart: 15 });
    const repaired = repairWithTemplates(src, findings);
    expect(repaired.applied).toHaveLength(1);
    expect(repaired.source).toContain('(bool success, ) = to.call{value: 1 ether}("");');
    expect(detectHeuristic(repaired.source)).toEqual([]);
  });

  it('acusa selfdestruct sem controle de acesso (SWC-106) e envio de ETH desprotegido (SWC-105)', () => {
    const src = wrap(`    function close(address payable to) external {
        selfdestruct(to);
    }

    function sweep(address payable to) external {
        to.transfer(address(this).balance);
    }`);
    const swcs = detectHeuristic(src).map((f) => `${f.swcId}:${f.functionName}`);
    expect(swcs).toEqual(['SWC-106:close', 'SWC-105:sweep']);
  });

  it('acusa block.timestamp em condição com severidade baixa (SWC-116)', () => {
    const src = wrap(`    function late() external view returns (bool) {
        if (block.timestamp > deadline) return true;
        return false;
    }`);
    expect(detectHeuristic(src)).toMatchObject([{ swcId: 'SWC-116', severity: 'low' }]);
  });

  it('ignora padrões dentro de comentários e strings', () => {
    const src = wrap(`    // require(tx.origin == owner);
    function note() external pure returns (string memory) {
        return "tx.origin == owner";
    }`);
    expect(detectHeuristic(src)).toEqual([]);
  });

  it('não confunde transfer de token (2 argumentos) com envio de ETH', () => {
    const src = wrap(`    function pay(address token, address to) external {
        IToken(token).transfer(to, 10);
    }`).replace('contract Exemplo', 'interface IToken { function transfer(address, uint256) external returns (bool); }\n\ncontract Exemplo');
    expect(detectHeuristic(src)).toEqual([]);
  });

  it('o template de reentrância aplica checks-effects-interactions, desfaz o unchecked e adiciona trava real', () => {
    const source = getScenario('reentrancy-bank')!.source;
    const repaired = repairWithTemplates(source, detectHeuristic(source));
    expect(repaired.skipped).toEqual([]);
    const out = repaired.source;
    expect(out.indexOf('balances[msg.sender] -= amount;')).toBeLessThan(out.indexOf('msg.sender.call{value: amount}'));
    expect(out).not.toContain('unchecked');
    expect(out).toContain('function withdraw(uint256 amount) external nonReentrant {');
    expect(out).toContain('require(!locked, "reentrancia bloqueada");');
    expect(out).not.toMatch(/\n\s*\n\s*\}\n\n\s*\/\/\/ Total/); // sem linha em branco sobrando no fim de withdraw()
    expect(detectHeuristic(out)).toEqual([]);
  });
});
