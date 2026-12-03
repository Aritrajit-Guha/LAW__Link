document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('reportForm');
  const filesInput = document.getElementById('evidence');
  const fileList = document.getElementById('fileList');
  const description = document.getElementById('description');
  const status = document.getElementById('formStatus');
  const button = document.getElementById('submitButton');
  const maxFiles = 3;
  const maxFileBytes = 10 * 1024 * 1024;
  const allowedTypes = /^(image\/|audio\/|video\/|application\/pdf$)/;
  const backendURL = location.hostname === 'localhost' || location.hostname === '127.0.0.1'
    ? 'http://localhost:5000'
    : 'https://law-link.onrender.com';

  description.addEventListener('input', () => {
    document.getElementById('charCount').textContent = description.value.length;
  });

  filesInput.addEventListener('change', () => {
    status.textContent = '';
    status.classList.remove('success');
    const files = [...filesInput.files];
    const issue = files.length > maxFiles ? 'Choose no more than 3 files.' :
      files.find(file => file.size > maxFileBytes) ? 'Each file must be 10 MB or smaller.' :
      files.find(file => !allowedTypes.test(file.type)) ? 'Use images, PDF, audio, or video files.' : '';
    if (issue) {
      filesInput.value = '';
      fileList.replaceChildren();
      status.textContent = issue;
      return;
    }
    fileList.replaceChildren(...files.map(file => {
      const row = document.createElement('li');
      row.textContent = `${file.name} · ${(file.size / (1024 * 1024)).toFixed(2)} MB`;
      return row;
    }));
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    status.textContent = '';
    status.classList.remove('success');
    button.disabled = true;
    button.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving report…';

    const data = new FormData(form);
    data.set('anonymous', String(document.getElementById('anonymous').checked));
    data.delete('confirm');
    try {
      const response = await fetch(`${backendURL}/api/bribe-abuse-reports`, {
        method: 'POST',
        body: data
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not save the report. Please try again.');

      document.getElementById('referenceId').textContent = result.referenceId;
      document.getElementById('successMessage').textContent = result.message;
      document.getElementById('successCard').hidden = false;
      form.reset();
      fileList.replaceChildren();
      document.getElementById('charCount').textContent = '0';
      status.textContent = 'Report saved.';
      status.classList.add('success');
      document.getElementById('successCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (error) {
      status.textContent = error.message || 'The server could not be reached. Please try again.';
    } finally {
      button.disabled = false;
      button.innerHTML = '<i class="fa-solid fa-lock"></i> Save report securely';
    }
  });
});
