(() => {
  const form = document.getElementById("loginForm");
  const usernameInput = document.getElementById("username");
  const passwordInput = document.getElementById("password");
  const rememberInput = document.getElementById("remember");
  const submitBtn = document.getElementById("submitBtn");
  const btnLabel = document.getElementById("btnLabel");
  const btnSpinner = document.getElementById("btnSpinner");
  const alertBox = document.getElementById("alertBox");
  const alertText = document.getElementById("alertText");
  const togglePassBtn = document.getElementById("togglePassword");
  const eyeOpen = document.getElementById("eyeOpen");
  const eyeClosed = document.getElementById("eyeClosed");
  const loadingOverlay = document.getElementById("loadingOverlay");
  const loadingTitle = document.getElementById("loadingTitle");
  const loadingSub = document.getElementById("loadingSub");

  if (!form) return;

  function showError(message) {
    alertText.textContent = message;
    alertBox.hidden = false;
  }

  function hideError() {
    alertBox.hidden = true;
  }

  function setSubmitting(isSubmitting) {
    submitBtn.disabled = isSubmitting;
    btnLabel.textContent = isSubmitting ? "Memverifikasi..." : "Masuk";
    btnSpinner.hidden = !isSubmitting;
  }

  function showLoadingOverlay(title, subtitle) {
    loadingTitle.textContent = title;
    loadingSub.textContent = subtitle;
    loadingOverlay.hidden = false;
  }

  function hideLoadingOverlay() {
    loadingOverlay.hidden = true;
  }

  togglePassBtn.addEventListener("click", () => {
    const isVisible = passwordInput.type === "text";
    passwordInput.type = isVisible ? "password" : "text";
    togglePassBtn.setAttribute("aria-pressed", String(!isVisible));
    togglePassBtn.setAttribute(
      "aria-label",
      isVisible ? "Tampilkan password" : "Sembunyikan password",
    );
    eyeOpen.hidden = !isVisible;
    eyeClosed.hidden = isVisible;
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    hideError();

    const username = usernameInput.value.trim();
    const password = passwordInput.value;

    if (!username || !password) {
      showError("Username dan password wajib diisi.");
      (!username ? usernameInput : passwordInput).focus();
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const nextUrl = params.get("next");

    setSubmitting(true);
    showLoadingOverlay("Memverifikasi Kredensial", "AUTH SESSION CHECK...");

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          username,
          password,
          remember: rememberInput.checked,
          next: nextUrl,
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        hideLoadingOverlay();
        setSubmitting(false);
        showError(data.message || "Username atau password salah.");
        passwordInput.select();
        return;
      }

      showLoadingOverlay("Login Berhasil", "MEMBUKA DASHBOARD SMARTOIL...");
      setTimeout(() => {
        window.location.assign(data.redirect || "/dashboard");
      }, 350);
    } catch (_) {
      hideLoadingOverlay();
      setSubmitting(false);
      showError(
        "Tidak dapat terhubung ke server. Periksa koneksi jaringan Anda.",
      );
    }
  });
})();
