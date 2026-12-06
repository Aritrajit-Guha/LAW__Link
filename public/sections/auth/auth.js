let mode = "login";

const formTitle = document.getElementById("form-title");
const confirmPassword = document.getElementById("confirm-password");
const toggleText = document.getElementById("toggle-text");
const submitBtn = document.getElementById("submit-btn");
const form = document.getElementById("authForm");
const emergencyContactsFieldset = document.getElementById("emergency-contacts");

// Detect environment
const backendURL = window.location.hostname.includes("localhost")
  ? "http://localhost:5000"
  : "https://law-link.onrender.com";

// Switch mode function (Fix: No stacking event listeners now)
function switchMode() {
  mode = mode === "login" ? "signup" : "login";

  formTitle.textContent = mode === "signup" ? "Sign Up for LawLink" : "Login to LawLink";
  confirmPassword.style.display = mode === "signup" ? "block" : "none";
  confirmPassword.required = mode === "signup";
  emergencyContactsFieldset.style.display = mode === "signup" ? "block" : "none";
  document.getElementById("family-contact-name-1").required = mode === "signup";
  document.getElementById("family-contact-phone-1").required = mode === "signup";
  submitBtn.textContent = mode === "signup" ? "Sign Up" : "Login";

  toggleText.innerHTML = mode === "signup"
    ? `Already have an account? <a href="#" id="toggle-link">Login</a>`
    : `Don't have an account? <a href="#" id="toggle-link">Sign Up</a>`;

  // Reattach event listener cleanly
  document.getElementById("toggle-link").addEventListener("click", (e) => {
    e.preventDefault();
    switchMode();
  });
}

// Initial setup
document.getElementById("toggle-link").addEventListener("click", (e) => {
  e.preventDefault();
  switchMode();
});

// Handle form submit
form.addEventListener("submit", async (e) => {
  e.preventDefault();

  const username = document.getElementById("username").value.trim().toLowerCase();
  const password = document.getElementById("password").value.trim();
  const confirm = document.getElementById("confirm-password").value.trim();
  const role = document.getElementById("role").value;

  if (!role) {
    alert("❌ Please select a role.");
    return;
  }

  if (mode === "signup" && password !== confirm) {
    alert("❌ Passwords do not match.");
    return;
  }

  let emergencyContacts = [];
  if (mode === "signup") {
    const entries = [1, 2].map(index => ({
      name: document.getElementById(`family-contact-name-${index}`).value.trim(),
      phone: document.getElementById(`family-contact-phone-${index}`).value.trim()
    }));
    const secondEntryStarted = Boolean(entries[1].name || entries[1].phone);
    if (secondEntryStarted && (!entries[1].name || !entries[1].phone)) {
      alert("Please enter both a name and phone number for the second contact, or leave both empty.");
      return;
    }
    emergencyContacts = entries.filter(contact => contact.name && contact.phone).map(contact => ({
      ...contact,
      phone: contact.phone.replace(/[\s().-]/g, "")
    }));
    if (emergencyContacts.some(contact => !/^\+?[1-9]\d{7,14}$/.test(contact.phone))) {
      alert("Enter family phone numbers with a country code, such as +91 followed by the number.");
      return;
    }
  }

  submitBtn.disabled = true;
  submitBtn.innerHTML = '<span class="loader"></span> Processing...';

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    const res = await fetch(`${backendURL}/api/${mode}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, role, emergencyContacts }),
      signal: controller.signal
    });

    clearTimeout(timeout);

    const data = await res.json();

    if (res.ok && data.success) {
      localStorage.setItem("auth", "true");
      localStorage.setItem("authRole", data.role || role);
      const savedContacts = Array.isArray(data.emergencyContacts) ? data.emergencyContacts : emergencyContacts;
      localStorage.setItem("lawlink_emergency_contacts", JSON.stringify(savedContacts));
      localStorage.setItem("lawlink_username", username);
      alert(`✅ ${mode === "signup" ? "Signup" : "Login"} successful!`);
      window.location.href = "/";
    } else {
      const legacyBackendMessage = res.status === 401 && data.message === "Invalid credentials"
        ? "This server is still using temporary accounts. Deploy the updated backend, then create your account again so it can be saved permanently."
        : data.message || "Something went wrong.";
      alert(`❌ ${legacyBackendMessage}`);
    }
  } catch (err) {
    if (err.name === "AbortError") {
      alert("⚠️ Request timed out. Please check your network.");
    } else {
      alert("❌ Network error: " + err.message);
    }
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = mode === "signup" ? "Sign Up" : "Login";
  }
});
