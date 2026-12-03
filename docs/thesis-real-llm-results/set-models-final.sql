-- Configuration for the runs after phase 6 (opencode free quota exhausted for all oc/ models used;
-- Gemini 3 Flash Preview daily quota exhausted): Gemini Flash-Lite free tier through the local 9Router.
update "Agent" set "modelRouteConfig" = jsonb_build_object('provider','opencode','fallbackProvider','opencode','model', case
  when role in ('ARCHITECT','DEV','QA') then 'gemini/gemini-3.5-flash-lite'
  else 'gemini/gemini-3.1-flash-lite-preview' end);
select role, "modelRouteConfig"->>'model' as model from "Agent" order by role;
