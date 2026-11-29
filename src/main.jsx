import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import App from "./App.jsx";
import Scan from "./pages/Scan.jsx";
import { useRoute } from "./lib/router.js";
import "./styles.css";

// The data loggers' scan page (#/scan) is a phone page of its own, without the dashboard
// around it (and without starting the simulated data).
function Root() {
  const route = useRoute();
  return route.page === "scan" ? <Scan route={route} /> : <App />;
}

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
