// 和后端通信：在 AstrBot 面板里用宿主注入的 bridge，独立页面里用同样接口的 fetch 版本

import { dialog, h } from "./ui.js";

const TOKEN_KEY = "help-menu-token";

function standalone() {
  document.documentElement.dataset.theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (event) => {
    document.documentElement.dataset.theme = event.matches ? "dark" : "light";
  });
  let token = sessionStorage.getItem(TOKEN_KEY) || "";
  let asking = null;

  const askToken = (message) => {
    asking ??= (async () => {
      const input = h("input", { type: "password", class: "input", "aria-label": "访问密钥", autocomplete: "current-password" });
      let value = null;
      while (!value) {
        value = await dialog({
          title: "输入访问密钥",
          body: [h("p", { class: "muted" }, `${message}。密钥在插件配置的“独立页面”里设置，或查看数据目录的 web_token 文件。`), input],
          actions: [{ label: "进入", value: () => input.value.trim(), kind: "primary" }],
        });
      }
      token = value;
      sessionStorage.setItem(TOKEN_KEY, token);
      asking = null;
    })();
    return asking;
  };

  const send = async (method, endpoint, { params, body } = {}) => {
    const url = `./api/${endpoint}${params ? `?${new URLSearchParams(params)}` : ""}`;
    for (;;) {
      const headers = { Authorization: `Bearer ${token}` };
      if (body && !(body instanceof FormData)) headers["Content-Type"] = "application/json";
      const response = await fetch(url, {
        method,
        headers,
        body: body && !(body instanceof FormData) ? JSON.stringify(body) : body,
      });
      if (response.ok) return response;
      const result = await response.json().catch(() => ({}));
      if (response.status !== 401) throw new Error(result.message || `请求失败（${response.status}）`);
      await askToken(result.message || "需要访问密钥");
    }
  };

  return {
    ready: async () => ({}),
    apiGet: async (endpoint, params) => (await send("GET", endpoint, { params })).json(),
    apiPost: async (endpoint, body = {}) => (await send("POST", endpoint, { body })).json(),
    upload: async (endpoint, file) => {
      const body = new FormData();
      body.append("file", file, file.name);
      return (await send("POST", endpoint, { body })).json();
    },
    download: async (endpoint, params, filename) => {
      const blob = await (await send("GET", endpoint, { params })).blob();
      const link = h("a", { href: URL.createObjectURL(blob), download: filename });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    },
  };
}

export const bridge = window.AstrBotPluginView || standalone();

/** 选一个本地文件。 */
export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept, hidden: true });
    input.addEventListener("change", () => {
      resolve(input.files[0] || null);
      input.remove();
    });
    input.addEventListener("cancel", () => {
      resolve(null);
      input.remove();
    });
    document.body.append(input);
    input.click();
  });
}
