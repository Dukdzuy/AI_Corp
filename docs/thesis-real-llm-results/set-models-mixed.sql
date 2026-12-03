-- Final configuration of the measured runs: free models through the local 9Router.
-- opencode free quota ran out on 2026-11-30 for deepseek-v4.1-flash, mimo-v2.6-flash and
-- nemotron-3.5-super-vl (FreeUsageLimitError) and Gemini 3 Flash Preview (429), so the heavy
-- JSON/code roles use Gemini Flash-Lite; the two opencode models that still answer keep their roles.
update "Agent" set "modelRouteConfig" = jsonb_build_object('provider','opencode','fallbackProvider','opencode','model', case role
  when 'CEO' then 'oc/nemotron-3.5-lightning-free'
  when 'BA' then 'oc/flint-40b-free'
  when 'ARCHITECT' then 'gemini/gemini-3.5-flash-lite'
  when 'PM' then 'gemini/gemini-3.1-flash-lite-preview'
  when 'DEV' then 'gemini/gemini-3.5-flash-lite'
  when 'QC' then 'gemini/gemini-3.1-flash-lite-preview'
  when 'QA' then 'gemini/gemini-3.5-flash-lite'
  when 'MARKETING' then 'oc/nemotron-3.5-lightning-free' end);
select role, "modelRouteConfig"->>'model' as model from "Agent" order by role;
