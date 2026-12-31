'use client';

import { BLOCK_CATEGORIES, BLOCKS, type NodeType } from '@flowforge/engine';
import { Star } from 'lucide-react';
import { useEffect, useState, type RefObject } from 'react';
import { BLOCK_ICONS, readFavorites, writeFavorites } from './blocks';
import { DRAG_TYPE } from './Canvas';

interface Props {
  onInsert: (type: NodeType) => void;
  /** Where the click will put the block. */
  hint: string;
  searchRef: RefObject<HTMLInputElement | null>;
  disabled: boolean;
}

const normalize = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

export function Palette({ onInsert, hint, searchRef, disabled }: Props) {
  const [search, setSearch] = useState('');
  const [favorites, setFavorites] = useState<NodeType[]>([]);
  useEffect(() => setFavorites(readFavorites()), []);

  const wanted = normalize(search.trim());
  const blocks = Object.values(BLOCKS).filter(
    (block) => !wanted || normalize([block.label, block.description, ...block.keywords].join(' ')).includes(wanted),
  );
  const groups = [
    { title: 'Favoritos', items: blocks.filter((block) => favorites.includes(block.type)) },
    ...BLOCK_CATEGORIES.map((category) => ({ title: category as string, items: blocks.filter((block) => block.category === category) })),
  ].filter((group) => group.items.length);

  const toggle = (type: NodeType) => {
    const next = favorites.includes(type) ? favorites.filter((item) => item !== type) : [...favorites, type];
    setFavorites(next);
    writeFavorites(next);
  };

  return (
    <div className="panel-body stack">
      <label className="field">
        <span>Buscar bloco (atalho: /)</span>
        <input
          ref={searchRef}
          className="input"
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            const first = blocks[0];
            if (event.key === 'Enter' && first && !disabled) onInsert(first.type);
          }}
        />
      </label>
      <p className="small muted">{hint}</p>
      {groups.length ? null : <p className="muted">Nenhum bloco corresponde à busca.</p>}
      {groups.map((group) => (
        <section key={group.title} aria-label={group.title}>
          <h3 className="palette-title">{group.title}</h3>
          <ul className="palette">
            {group.items.map((block) => {
              const Icon = BLOCK_ICONS[block.type];
              const favorite = favorites.includes(block.type);
              return (
                <li key={block.type}>
                  <button
                    type="button"
                    className="palette-item"
                    draggable={!disabled}
                    disabled={disabled}
                    title={block.description}
                    onDragStart={(event) => {
                      event.dataTransfer.setData(DRAG_TYPE, block.type);
                      event.dataTransfer.effectAllowed = 'copy';
                    }}
                    onClick={() => onInsert(block.type)}
                  >
                    <Icon size={18} aria-hidden="true" />
                    <span>{block.label}</span>
                  </button>
                  <button type="button" className="btn btn-quiet btn-icon" aria-pressed={favorite} onClick={() => toggle(block.type)}>
                    <Star size={16} aria-hidden="true" fill={favorite ? 'currentColor' : 'none'} />
                    <span className="sr-only">Favorito: {block.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
