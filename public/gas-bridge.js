/**
 * Client-side bridge so existing Scripts.html (google.script.run) works on Vercel
 * without modifying the original Google Apps Script UI code.
 */
(function () {
  if (window.google && window.google.script && window.google.script.run) {
    return; // Running inside Google Apps Script
  }

  function openPrintableReport(html) {
    const win = window.open('', '_blank', 'width=1024,height=768');
    if (win) {
      win.document.open();
      win.document.write(html);
      win.document.close();
      return;
    }

    // Fallback when popup is blocked: hidden iframe print
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);
    iframe.contentDocument.open();
    iframe.contentDocument.write(html);
    iframe.contentDocument.close();
    setTimeout(function () {
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
      setTimeout(function () {
        document.body.removeChild(iframe);
      }, 2000);
    }, 500);
  }

  async function invokeServer(fn, args, successHandler, failureHandler) {
    try {
      const res = await fetch('/api/rpc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ fn: fn, args: args })
      });

      const contentType = res.headers.get('content-type') || '';
      const payload = contentType.includes('application/json') ? await res.json() : null;

      if (res.status === 401 && fn !== 'authenticateUser') {
        sessionStorage.removeItem('currentUser');
        if (typeof window.showLoginScreen === 'function') {
          window.showLoginScreen();
        }
        const err = new Error((payload && payload.error) || 'กรุณาเข้าสู่ระบบใหม่อีกครั้ง');
        if (typeof failureHandler === 'function') failureHandler(err);
        return;
      }

      if (!res.ok || (payload && payload.ok === false)) {
        const err = new Error((payload && payload.error) || ('HTTP ' + res.status));
        if (typeof failureHandler === 'function') failureHandler(err);
        return;
      }

      const result = payload ? payload.result : null;

      // On Vercel, render a crisp Thai print-ready HTML report instead of server PDF bytes
      if (fn === 'generatePDFReport' && result && result.type === 'html_report') {
        if (typeof window.hideLoading === 'function') window.hideLoading();
        if (typeof window.Swal !== 'undefined') {
          window.Swal.fire({
            icon: 'success',
            title: 'จัดทำรายงานเสร็จสิ้น!',
            text: 'กำลังเปิดหน้ารายงานสำหรับพิมพ์หรือบันทึกเป็น PDF',
            confirmButtonColor: '#2E4F4F',
            timer: 1800,
            timerProgressBar: true
          });
        }
        openPrintableReport(result.html);
        return;
      }

      if (typeof successHandler === 'function') {
        successHandler(result);
      }
    } catch (err) {
      if (typeof failureHandler === 'function') {
        failureHandler(err instanceof Error ? err : new Error(String(err)));
      }
    }
  }

  function createRunner(successHandler, failureHandler) {
    return new Proxy(
      {
        withSuccessHandler: function (fn) {
          return createRunner(fn, failureHandler);
        },
        withFailureHandler: function (fn) {
          return createRunner(successHandler, fn);
        }
      },
      {
        get: function (target, prop) {
          if (prop in target) return target[prop];
          if (typeof prop !== 'string') return undefined;
          return function () {
            const args = Array.prototype.slice.call(arguments);
            invokeServer(prop, args, successHandler, failureHandler);
          };
        }
      }
    );
  }

  window.google = window.google || {};
  window.google.script = window.google.script || {};
  window.google.script.run = createRunner(null, null);

  // Clear server HttpOnly session cookie when user logs out
  window.addEventListener('DOMContentLoaded', function () {
    const origShowLogin = window.showLoginScreen;
    if (typeof origShowLogin === 'function') {
      window.showLoginScreen = function () {
        if (!sessionStorage.getItem('currentUser')) {
          fetch('/api/rpc', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ fn: 'logout', args: [] })
          }).catch(function () {});
        }
        return origShowLogin.apply(this, arguments);
      };
    }
  });
})();
