// vite.config.ts
import { defineConfig, loadEnv } from "file:///E:/app/%E8%BD%AF%E5%B7%A5%E5%AD%A6%E9%99%A2%E5%9F%BA%E5%BB%BA/iwiki/node_modules/vite/dist/node/index.js";
import vue from "file:///E:/app/%E8%BD%AF%E5%B7%A5%E5%AD%A6%E9%99%A2%E5%9F%BA%E5%BB%BA/iwiki/node_modules/@vitejs/plugin-vue/dist/index.mjs";
import { resolve } from "path";
var __vite_injected_original_dirname = "E:\\app\\\u8F6F\u5DE5\u5B66\u9662\u57FA\u5EFA\\iwiki\\apps\\iwiki-web";
function dynamicBasePlugin(subdomainHosts, pathMount) {
  const snippet = `<script>(function(){var h=location.hostname.toLowerCase(),subs=${JSON.stringify(
    subdomainHosts
  )},mount=${JSON.stringify(pathMount)},base="/";for(var i=0;i<subs.length;i++){var s=subs[i];if(h===s||h.endsWith("."+s)){base="/";break}}if(base==="/"&&(location.pathname===mount||location.pathname.indexOf(mount+"/")===0)){base=mount+"/"}var el=document.createElement("base");el.href=base;document.head.insertBefore(el,document.head.firstChild)})();</script>`;
  return {
    name: "iwiki-dynamic-base",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        return html.replace("<head>", `<head>
    ${snippet}`);
      }
    }
  };
}
var vite_config_default = defineConfig(({ mode }) => {
  const env = loadEnv(mode, __vite_injected_original_dirname, "");
  const subdomainHosts = (env.VITE_SUBDOMAIN_HOSTS || "iwiki.ssemarket.cn").split(",").map((s) => s.trim()).filter(Boolean);
  return {
    base: env.VITE_BASE_PATH || "/",
    plugins: [vue(), dynamicBasePlugin(subdomainHosts, "/iwiki")],
    resolve: {
      alias: {
        "@": resolve(__vite_injected_original_dirname, "src"),
        "@sse/ui": resolve(__vite_injected_original_dirname, "../../packages/sse-ui/src/index.ts")
      }
    },
    server: {
      port: Number(env.VITE_DEV_PORT || 5173),
      strictPort: true,
      open: true,
      fs: {
        allow: [resolve(__vite_injected_original_dirname, "../..")]
      },
      proxy: {
        "/api": {
          target: env.VITE_DEV_API_PROXY || "http://127.0.0.1:3001",
          changeOrigin: true,
          configure: (proxy) => {
            proxy.on("proxyRes", (proxyRes) => {
              if (proxyRes.headers["content-type"]?.includes("text/event-stream")) {
                proxyRes.headers["cache-control"] = "no-cache, no-transform";
                proxyRes.headers["x-accel-buffering"] = "no";
              }
            });
          }
        },
        // WebSocket（通知实时推送）由 API 进程同端口提供，路径 /ws
        "/ws": {
          target: env.VITE_DEV_API_PROXY || "http://127.0.0.1:3001",
          ws: true,
          changeOrigin: true
        }
      }
    }
  };
});
export {
  vite_config_default as default
};
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsidml0ZS5jb25maWcudHMiXSwKICAic291cmNlc0NvbnRlbnQiOiBbImNvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9kaXJuYW1lID0gXCJFOlxcXFxhcHBcXFxcXHU4RjZGXHU1REU1XHU1QjY2XHU5NjYyXHU1N0ZBXHU1RUZBXFxcXGl3aWtpXFxcXGFwcHNcXFxcaXdpa2ktd2ViXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ZpbGVuYW1lID0gXCJFOlxcXFxhcHBcXFxcXHU4RjZGXHU1REU1XHU1QjY2XHU5NjYyXHU1N0ZBXHU1RUZBXFxcXGl3aWtpXFxcXGFwcHNcXFxcaXdpa2ktd2ViXFxcXHZpdGUuY29uZmlnLnRzXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ltcG9ydF9tZXRhX3VybCA9IFwiZmlsZTovLy9FOi9hcHAvJUU4JUJEJUFGJUU1JUI3JUE1JUU1JUFEJUE2JUU5JTk5JUEyJUU1JTlGJUJBJUU1JUJCJUJBL2l3aWtpL2FwcHMvaXdpa2ktd2ViL3ZpdGUuY29uZmlnLnRzXCI7aW1wb3J0IHsgZGVmaW5lQ29uZmlnLCBsb2FkRW52LCB0eXBlIFBsdWdpbiB9IGZyb20gJ3ZpdGUnO1xyXG5pbXBvcnQgdnVlIGZyb20gJ0B2aXRlanMvcGx1Z2luLXZ1ZSc7XHJcbmltcG9ydCB7IHJlc29sdmUgfSBmcm9tICdwYXRoJztcclxuXHJcbi8qKiBcdTUzQ0NcdTUxNjVcdTUzRTNcdUZGMDgvaXdpa2kgXHU0RTBFXHU1QjUwXHU1N0RGXHVGRjA5XHU0RTBCIGluZGV4Lmh0bWwgXHU5ODdCXHU1MkE4XHU2MDAxIDxiYXNlPlx1RkYwQ1x1NTQyNlx1NTIxOVx1NkRGMVx1OTRGRSAuL2Fzc2V0cyBcdTRGMUEgNDA0L1x1NTZERVx1OTAwMCBIVE1MICovXHJcbmZ1bmN0aW9uIGR5bmFtaWNCYXNlUGx1Z2luKHN1YmRvbWFpbkhvc3RzOiBzdHJpbmdbXSwgcGF0aE1vdW50OiBzdHJpbmcpOiBQbHVnaW4ge1xyXG4gIGNvbnN0IHNuaXBwZXQgPSBgPHNjcmlwdD4oZnVuY3Rpb24oKXt2YXIgaD1sb2NhdGlvbi5ob3N0bmFtZS50b0xvd2VyQ2FzZSgpLHN1YnM9JHtKU09OLnN0cmluZ2lmeShcclxuICAgIHN1YmRvbWFpbkhvc3RzXHJcbiAgKX0sbW91bnQ9JHtKU09OLnN0cmluZ2lmeShwYXRoTW91bnQpfSxiYXNlPVwiL1wiO2Zvcih2YXIgaT0wO2k8c3Vicy5sZW5ndGg7aSsrKXt2YXIgcz1zdWJzW2ldO2lmKGg9PT1zfHxoLmVuZHNXaXRoKFwiLlwiK3MpKXtiYXNlPVwiL1wiO2JyZWFrfX1pZihiYXNlPT09XCIvXCImJihsb2NhdGlvbi5wYXRobmFtZT09PW1vdW50fHxsb2NhdGlvbi5wYXRobmFtZS5pbmRleE9mKG1vdW50K1wiL1wiKT09PTApKXtiYXNlPW1vdW50K1wiL1wifXZhciBlbD1kb2N1bWVudC5jcmVhdGVFbGVtZW50KFwiYmFzZVwiKTtlbC5ocmVmPWJhc2U7ZG9jdW1lbnQuaGVhZC5pbnNlcnRCZWZvcmUoZWwsZG9jdW1lbnQuaGVhZC5maXJzdENoaWxkKX0pKCk7PC9zY3JpcHQ+YDtcclxuXHJcbiAgcmV0dXJuIHtcclxuICAgIG5hbWU6ICdpd2lraS1keW5hbWljLWJhc2UnLFxyXG4gICAgdHJhbnNmb3JtSW5kZXhIdG1sOiB7XHJcbiAgICAgIG9yZGVyOiAncHJlJyxcclxuICAgICAgaGFuZGxlcihodG1sKSB7XHJcbiAgICAgICAgcmV0dXJuIGh0bWwucmVwbGFjZSgnPGhlYWQ+JywgYDxoZWFkPlxcbiAgICAke3NuaXBwZXR9YCk7XHJcbiAgICAgIH0sXHJcbiAgICB9LFxyXG4gIH07XHJcbn1cclxuXHJcbmV4cG9ydCBkZWZhdWx0IGRlZmluZUNvbmZpZygoeyBtb2RlIH0pID0+IHtcclxuICBjb25zdCBlbnYgPSBsb2FkRW52KG1vZGUsIF9fZGlybmFtZSwgJycpO1xyXG4gIGNvbnN0IHN1YmRvbWFpbkhvc3RzID0gKGVudi5WSVRFX1NVQkRPTUFJTl9IT1NUUyB8fCAnaXdpa2kuc3NlbWFya2V0LmNuJylcclxuICAgIC5zcGxpdCgnLCcpXHJcbiAgICAubWFwKChzKSA9PiBzLnRyaW0oKSlcclxuICAgIC5maWx0ZXIoQm9vbGVhbik7XHJcblxyXG4gIHJldHVybiB7XHJcbiAgICBiYXNlOiBlbnYuVklURV9CQVNFX1BBVEggfHwgJy8nLFxyXG4gICAgcGx1Z2luczogW3Z1ZSgpLCBkeW5hbWljQmFzZVBsdWdpbihzdWJkb21haW5Ib3N0cywgJy9pd2lraScpXSxcclxuICAgIHJlc29sdmU6IHtcclxuICAgICAgYWxpYXM6IHtcclxuICAgICAgICAnQCc6IHJlc29sdmUoX19kaXJuYW1lLCAnc3JjJyksXHJcbiAgICAgICAgJ0Bzc2UvdWknOiByZXNvbHZlKF9fZGlybmFtZSwgJy4uLy4uL3BhY2thZ2VzL3NzZS11aS9zcmMvaW5kZXgudHMnKSxcclxuICAgICAgfSxcclxuICAgIH0sXHJcbiAgICBzZXJ2ZXI6IHtcclxuICAgICAgcG9ydDogTnVtYmVyKGVudi5WSVRFX0RFVl9QT1JUIHx8IDUxNzMpLFxyXG4gICAgICBzdHJpY3RQb3J0OiB0cnVlLFxyXG4gICAgICBvcGVuOiB0cnVlLFxyXG4gICAgICBmczoge1xyXG4gICAgICAgIGFsbG93OiBbcmVzb2x2ZShfX2Rpcm5hbWUsICcuLi8uLicpXSxcclxuICAgICAgfSxcclxuICAgICAgcHJveHk6IHtcclxuICAgICAgICAnL2FwaSc6IHtcclxuICAgICAgICAgIHRhcmdldDogZW52LlZJVEVfREVWX0FQSV9QUk9YWSB8fCAnaHR0cDovLzEyNy4wLjAuMTozMDAxJyxcclxuICAgICAgICAgIGNoYW5nZU9yaWdpbjogdHJ1ZSxcclxuICAgICAgICAgIGNvbmZpZ3VyZTogKHByb3h5KSA9PiB7XHJcbiAgICAgICAgICAgIHByb3h5Lm9uKCdwcm94eVJlcycsIChwcm94eVJlcykgPT4ge1xyXG4gICAgICAgICAgICAgIGlmIChwcm94eVJlcy5oZWFkZXJzWydjb250ZW50LXR5cGUnXT8uaW5jbHVkZXMoJ3RleHQvZXZlbnQtc3RyZWFtJykpIHtcclxuICAgICAgICAgICAgICAgIHByb3h5UmVzLmhlYWRlcnNbJ2NhY2hlLWNvbnRyb2wnXSA9ICduby1jYWNoZSwgbm8tdHJhbnNmb3JtJztcclxuICAgICAgICAgICAgICAgIHByb3h5UmVzLmhlYWRlcnNbJ3gtYWNjZWwtYnVmZmVyaW5nJ10gPSAnbm8nO1xyXG4gICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgfSk7XHJcbiAgICAgICAgICB9LFxyXG4gICAgICAgIH0sXHJcbiAgICAgICAgLy8gV2ViU29ja2V0XHVGRjA4XHU5MDFBXHU3N0U1XHU1QjlFXHU2NUY2XHU2M0E4XHU5MDAxXHVGRjA5XHU3NTMxIEFQSSBcdThGREJcdTdBMEJcdTU0MENcdTdBRUZcdTUzRTNcdTYzRDBcdTRGOUJcdUZGMENcdThERUZcdTVGODQgL3dzXHJcbiAgICAgICAgJy93cyc6IHtcclxuICAgICAgICAgIHRhcmdldDogZW52LlZJVEVfREVWX0FQSV9QUk9YWSB8fCAnaHR0cDovLzEyNy4wLjAuMTozMDAxJyxcclxuICAgICAgICAgIHdzOiB0cnVlLFxyXG4gICAgICAgICAgY2hhbmdlT3JpZ2luOiB0cnVlLFxyXG4gICAgICAgIH0sXHJcbiAgICAgIH0sXHJcbiAgICB9LFxyXG4gIH07XHJcbn0pO1xyXG4iXSwKICAibWFwcGluZ3MiOiAiO0FBQW9WLFNBQVMsY0FBYyxlQUE0QjtBQUN2WSxPQUFPLFNBQVM7QUFDaEIsU0FBUyxlQUFlO0FBRnhCLElBQU0sbUNBQW1DO0FBS3pDLFNBQVMsa0JBQWtCLGdCQUEwQixXQUEyQjtBQUM5RSxRQUFNLFVBQVUsa0VBQWtFLEtBQUs7QUFBQSxJQUNyRjtBQUFBLEVBQ0YsQ0FBQyxVQUFVLEtBQUssVUFBVSxTQUFTLENBQUM7QUFFcEMsU0FBTztBQUFBLElBQ0wsTUFBTTtBQUFBLElBQ04sb0JBQW9CO0FBQUEsTUFDbEIsT0FBTztBQUFBLE1BQ1AsUUFBUSxNQUFNO0FBQ1osZUFBTyxLQUFLLFFBQVEsVUFBVTtBQUFBLE1BQWUsT0FBTyxFQUFFO0FBQUEsTUFDeEQ7QUFBQSxJQUNGO0FBQUEsRUFDRjtBQUNGO0FBRUEsSUFBTyxzQkFBUSxhQUFhLENBQUMsRUFBRSxLQUFLLE1BQU07QUFDeEMsUUFBTSxNQUFNLFFBQVEsTUFBTSxrQ0FBVyxFQUFFO0FBQ3ZDLFFBQU0sa0JBQWtCLElBQUksd0JBQXdCLHNCQUNqRCxNQUFNLEdBQUcsRUFDVCxJQUFJLENBQUMsTUFBTSxFQUFFLEtBQUssQ0FBQyxFQUNuQixPQUFPLE9BQU87QUFFakIsU0FBTztBQUFBLElBQ0wsTUFBTSxJQUFJLGtCQUFrQjtBQUFBLElBQzVCLFNBQVMsQ0FBQyxJQUFJLEdBQUcsa0JBQWtCLGdCQUFnQixRQUFRLENBQUM7QUFBQSxJQUM1RCxTQUFTO0FBQUEsTUFDUCxPQUFPO0FBQUEsUUFDTCxLQUFLLFFBQVEsa0NBQVcsS0FBSztBQUFBLFFBQzdCLFdBQVcsUUFBUSxrQ0FBVyxvQ0FBb0M7QUFBQSxNQUNwRTtBQUFBLElBQ0Y7QUFBQSxJQUNBLFFBQVE7QUFBQSxNQUNOLE1BQU0sT0FBTyxJQUFJLGlCQUFpQixJQUFJO0FBQUEsTUFDdEMsWUFBWTtBQUFBLE1BQ1osTUFBTTtBQUFBLE1BQ04sSUFBSTtBQUFBLFFBQ0YsT0FBTyxDQUFDLFFBQVEsa0NBQVcsT0FBTyxDQUFDO0FBQUEsTUFDckM7QUFBQSxNQUNBLE9BQU87QUFBQSxRQUNMLFFBQVE7QUFBQSxVQUNOLFFBQVEsSUFBSSxzQkFBc0I7QUFBQSxVQUNsQyxjQUFjO0FBQUEsVUFDZCxXQUFXLENBQUMsVUFBVTtBQUNwQixrQkFBTSxHQUFHLFlBQVksQ0FBQyxhQUFhO0FBQ2pDLGtCQUFJLFNBQVMsUUFBUSxjQUFjLEdBQUcsU0FBUyxtQkFBbUIsR0FBRztBQUNuRSx5QkFBUyxRQUFRLGVBQWUsSUFBSTtBQUNwQyx5QkFBUyxRQUFRLG1CQUFtQixJQUFJO0FBQUEsY0FDMUM7QUFBQSxZQUNGLENBQUM7QUFBQSxVQUNIO0FBQUEsUUFDRjtBQUFBO0FBQUEsUUFFQSxPQUFPO0FBQUEsVUFDTCxRQUFRLElBQUksc0JBQXNCO0FBQUEsVUFDbEMsSUFBSTtBQUFBLFVBQ0osY0FBYztBQUFBLFFBQ2hCO0FBQUEsTUFDRjtBQUFBLElBQ0Y7QUFBQSxFQUNGO0FBQ0YsQ0FBQzsiLAogICJuYW1lcyI6IFtdCn0K
