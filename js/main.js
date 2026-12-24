const SUCCESS = "¡Gracias! Tu mensaje fue enviado. Te responderemos pronto.";
const btn = document.querySelector('header button');
const menu = document.getElementById('mobile-menu');
btn?.addEventListener('click', () => {
  menu.hidden = !menu.hidden;
  btn.setAttribute('aria-label', menu.hidden ? 'Abrir menú' : 'Cerrar menú');
});

const form = document.querySelector('main form');
form?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = form.querySelector('[type=submit]');
  const label = button.textContent;
  const note = form.querySelector('.form-note') || form.appendChild(document.createElement('p'));
  button.disabled = true;
  button.textContent = 'Enviando…';
  try {
    const res = await fetch('api/contact.php', { method: 'POST', body: new FormData(form) });
    const json = await res.json();
    if (!json.success) throw new Error(json.error);
    note.className = 'form-note text-success font-medium text-sm text-center';
    note.textContent = SUCCESS;
    form.reset();
  } catch (err) {
    note.className = 'form-note text-destructive text-sm font-medium';
    note.textContent = err.message || 'Algo salió mal.';
  }
  button.disabled = false;
  button.textContent = label;
});

// Carrusel del inicio: cambia de foto cada 3,8 s
const slides = [...document.querySelectorAll('img[style*="opacity"]')];
let current = 0;
slides.forEach((s, i) => Object.assign(s.style, { opacity: i ? 0 : 1, zIndex: i ? 0 : 1 }));
if (slides.length > 1) setInterval(() => {
  slides[current].style.opacity = 0;
  setTimeout(() => {
    slides[current].style.zIndex = 0;
    current = (current + 1) % slides.length;
    Object.assign(slides[current].style, { opacity: 1, zIndex: 1 });
  }, 600);
}, 3800);
