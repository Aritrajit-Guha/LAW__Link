document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('contactForm');
  const message = document.getElementById('message');
  const feedback = document.getElementById('formFeedback');

  document.getElementById('year').textContent = new Date().getFullYear();
  message.addEventListener('input', () => {
    document.getElementById('charCount').textContent = message.value.length;
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!form.reportValidity()) return;

    const name = document.getElementById('name').value.trim();
    const email = document.getElementById('email').value.trim();
    const subject = document.getElementById('subject').value;
    const body = `${message.value.trim()}\n\nFrom: ${name}\nReply-to: ${email}`;
    const mailto = `mailto:lawlinkproj@gmail.com?subject=${encodeURIComponent(`[LawLink] ${subject}`)}&body=${encodeURIComponent(body)}`;

    feedback.textContent = 'Your email app should open with this message ready. Review it, then send it from your email app.';
    feedback.classList.add('visible');
    window.location.href = mailto;
  });
});
