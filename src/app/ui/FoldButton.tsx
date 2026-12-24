import { FoldIcon } from './icons';

/** Opens every row in a list at once, or closes them all when they are all open. Shared so every list behaves the same. */
export function FoldButton({ allOpen, onClick }: { allOpen: boolean; onClick: () => void }) {
  const label = allOpen ? 'Collapse All' : 'Expand All';
  return (
    <button className="btn btnGhost btnSmall" aria-label={label} title={label} onClick={onClick}><FoldIcon open={allOpen} /></button>
  );
}
