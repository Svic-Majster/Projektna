// Pretvori vrednost v besedilo, ki je varno za vstavljanje v HTML.
export function escapeHtml(value)
{
	const replacements = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
	return String(value ?? '').replace(/[&<>"']/g, (char) => replacements[char]);
}

export function formatDate(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString('sl-SI');
}