import { defineConfig } from "vite";

const serverPort = process.env.PORT ?? "3000";

export default defineConfig({
  root: "client",
  server: {
    proxy: {
      "/line": { target: `http://localhost:${serverPort}`, ws: true },
    },
  },
});
