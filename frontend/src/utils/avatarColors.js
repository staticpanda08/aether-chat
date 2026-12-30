export const AVATAR_COLORS = [
  { id: 'emerald', label: 'Emerald', gradient: 'linear-gradient(135deg, #5acb96, #21775e)' },
  { id: 'cyan', label: 'Cyan', gradient: 'linear-gradient(135deg, #38bdf8, #0284c7)' },
  { id: 'indigo', label: 'Indigo', gradient: 'linear-gradient(135deg, #818cf8, #4f46e5)' },
  { id: 'rose', label: 'Rose', gradient: 'linear-gradient(135deg, #fb7185, #be123c)' },
  { id: 'amber', label: 'Amber', gradient: 'linear-gradient(135deg, #fbbf24, #b45309)' },
  { id: 'slate', label: 'Slate', gradient: 'linear-gradient(135deg, #94a3b8, #334155)' },
];

export function getAvatarGradient(colorId) {
  return AVATAR_COLORS.find((c) => c.id === colorId)?.gradient || AVATAR_COLORS[0].gradient;
}
