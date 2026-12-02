import { createContext, useContext } from 'react';

/** Nó do cabeçalho onde a página atual pode injetar conteúdo (ex.: selo do motor na plataforma). */
export const HeaderSlotContext = createContext<HTMLElement | null>(null);
export const useHeaderSlot = () => useContext(HeaderSlotContext);
