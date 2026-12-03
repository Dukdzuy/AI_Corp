-- One opencode free model (through the local 9Router, prefix oc/) per agent role.
-- oc/big-pickle, oc/iceman-free and oc/hy4-flash-free are not used: in a pre-test they spent the
-- whole max_tokens budget (2500) on reasoning and returned empty content, so no JSON for the OOAD schema.
update "Agent" set "modelRouteConfig" = jsonb_build_object('provider','opencode','fallbackProvider','opencode','model', case role
  when 'CEO' then 'oc/nemotron-3.5-lightning-free'
  when 'BA' then 'oc/flint-40b-free'
  when 'ARCHITECT' then 'oc/deepseek-v4.1-flash-free'
  when 'PM' then 'oc/nemotron-3.5-super-vl-free'
  when 'DEV' then 'oc/mimo-v2.6-flash-free'
  when 'QC' then 'oc/deepseek-v4.1-flash-free'
  when 'QA' then 'oc/nemotron-3.5-super-vl-free'
  when 'MARKETING' then 'oc/nemotron-3.5-lightning-free' end);
select role, "modelRouteConfig"->>'model' as model from "Agent" order by role;
