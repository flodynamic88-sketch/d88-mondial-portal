-- ============================================================================
-- Mercury: "Stores by Area" -- backfill v2, matching against branch_name
-- ============================================================================
-- Migration 0097's backfill matched against flo.branches.region / .province /
-- .city_municipality, assuming those free-text columns held geographic data.
-- Live check after running 0097 showed all 3 columns are NULL for every one
-- of the 577 branches that didn't get classified -- those columns are simply
-- never populated in this dataset.
--
-- What IS populated: branch_name (e.g. "MDC #184 TAGUIG GENERAL LUNA",
-- "#3000 - MD BATAAN MARIVELES POBLACION", "MDC #947 KORONADAL ZULUETA").
-- The city/municipality (and sometimes province) name is embedded directly
-- in the branch name text. This migration re-runs the area backfill against
-- branch_name (falling back to delivery_address, which mirrors branch_name
-- for most rows), using an expanded city/municipality keyword list per area
-- since branch names reference cities/towns, not province names.
--
-- Only fills area where still NULL -- never overwrites a value staff already
-- set by hand via the Branches form. Anything that still doesn't match stays
-- NULL for manual tagging, same fallback as 0097.
-- ============================================================================

update flo.branches
set area = 'NCR'
where area is null
  and (coalesce(branch_name, '') || ' ' || coalesce(delivery_address, '')) ~* (
    'ncr|metro ?manila|national capital' ||
    '|manila|quezon ?city|\bqc\b|makati|pasig|taguig|caloocan|pasay' ||
    '|para(ñ|n)aque|las pi(ñ|n)as|muntinlupa|marikina|valenzuela|malabon' ||
    '|navotas|san juan|mandaluyong|pateros' ||
    '|ermita|malate|intramuros|binondo|quiapo|\btondo\b|sampaloc|sta\.? ?mesa' ||
    '|pandacan|\bpaco\b|port ?area|novaliches|fairview|commonwealth|\bcubao\b' ||
    '|diliman|katipunan|\blibis\b|ortigas|\bbgc\b|bonifacio global city|mckinley' ||
    '|alabang|acropolis'
  );

update flo.branches
set area = 'Luzon North'
where area is null
  and (coalesce(branch_name, '') || ' ' || coalesce(delivery_address, '')) ~* (
    'ilocos norte|ilocos sur|\blaoag\b|\bbatac\b|\bvigan\b|\bcandon\b' ||
    '|la union|san fernando city|\bbauang\b|\bagoo\b' ||
    '|pangasinan|\bdagupan\b|urdaneta|alaminos|lingayen|binmaley|calasiao' ||
    '|cagayan valley|\btuguegarao\b|\baparri\b' ||
    '|\bisabela\b|\bilagan\b|cauayan|santiago' ||
    '|nueva vizcaya|\bsolano\b|bayombong' ||
    '|\bquirino\b|\bbatanes\b' ||
    '|\bpampanga\b|\bangeles\b|san fernando pampanga|mabalacat' ||
    '|\btarlac\b|concepcion tarlac' ||
    '|\bzambales\b|olongapo|\biba\b' ||
    '|\bbataan\b|\bbalanga\b|\bmariveles\b|dinalupihan|\borani\b' ||
    '|\bbulacan\b|\bmalolos\b|meycauayan|\bmarilao\b|sta\.? ?maria|baliwag|\bbocaue\b|\bpulilan\b|\bplaridel\b' ||
    '|nueva ecija|cabanatuan|\bgapan\b|san jose nueva ecija|\bpalayan\b' ||
    '|\baurora\b|\bbaler\b' ||
    '|\bbenguet\b|\bbaguio\b|la trinidad' ||
    '|mountain province|\bifugao\b|\bapayao\b|\bkalinga\b|\babra\b|\bcar\b'
  );

update flo.branches
set area = 'Luzon South'
where area is null
  and (coalesce(branch_name, '') || ' ' || coalesce(delivery_address, '')) ~* (
    '\bcavite\b|dasmarinas|\bbacoor\b|\bimus\b|general trias|tagaytay|trece martires|\bkawit\b|\bsilang\b|\bnaic\b|\btanza\b' ||
    '|\blaguna\b|calamba|sta\.? ?rosa|\bbinan\b|san pablo|los banos|cabuyao|sta\.? ?cruz laguna' ||
    '|batangas|\blipa\b|\btanauan\b|sto\.? ?tomas|nasugbu|lemery' ||
    '|\brizal\b|antipolo|\bcainta\b|\btaytay\b|\bangono\b|binangonan|montalban|san mateo rizal' ||
    '|\bquezon\b|\blucena\b|\btayabas\b|candelaria|\bsariaya\b|\blucban\b' ||
    '|oriental mindoro|occidental mindoro|\bcalapan\b|puerto galera|san jose mindoro|\bmamburao\b' ||
    '|marinduque|\bboac\b' ||
    '|\bromblon\b|\bodiongan\b' ||
    '|\bpalawan\b|puerto princesa|\bcoron\b|el nido' ||
    '|camarines norte|\bdaet\b' ||
    '|camarines sur|\bnaga\b|\biriga\b|\bpili\b' ||
    '|\balbay\b|legazpi|\btabaco\b|\bdaraga\b|\bligao\b' ||
    '|sorsogon|\bbulan\b' ||
    '|catanduanes|\bvirac\b' ||
    '|\bmasbate\b'
  );

update flo.branches
set area = 'Visayas'
where area is null
  and (coalesce(branch_name, '') || ' ' || coalesce(delivery_address, '')) ~* (
    '\baklan\b|\bkalibo\b|boracay|\bmalay\b' ||
    '|antique|san jose antique' ||
    '|\bcapiz\b|roxas city' ||
    '|\biloilo\b|\boton\b|\bpavia\b|\bjaro\b' ||
    '|negros occidental|\bbacolod\b|\bbago\b|talisay negros|\bsilay\b|\bcadiz\b' ||
    '|\bguimaras\b|\bjordan\b' ||
    '|\bcebu\b|\bmandaue\b|lapu-?lapu|toledo cebu|\bdanao\b|consolacion|\bcarcar\b' ||
    '|\bbohol\b|tagbilaran|\bpanglao\b' ||
    '|negros oriental|dumaguete|\bbais\b|\btanjay\b' ||
    '|\bsiquijor\b' ||
    '|\bleyte\b|\btacloban\b|\bormoc\b|\bpalo\b|tanauan leyte' ||
    '|southern leyte|\bmaasin\b' ||
    '|\bsamar\b|catbalogan|calbayog|borongan' ||
    '|\bbiliran\b|\bnaval\b'
  );

update flo.branches
set area = 'Mindanao'
where area is null
  and (coalesce(branch_name, '') || ' ' || coalesce(delivery_address, '')) ~* (
    'zamboanga|\bpagadian\b|\bdipolog\b' ||
    '|cagayan de oro|\bozamiz\b|\bgingoog\b|oroquieta|\btangub\b' ||
    '|\bbukidnon\b|malaybalay|\bvalencia\b' ||
    '|\biligan\b|\bmarawi\b|\blanao\b' ||
    '|\bdavao\b|\btagum\b|\bpanabo\b|\bdigos\b|\bmati\b|\bsamal\b' ||
    '|\bcotabato\b|\bkidapawan\b|\bmidsayap\b' ||
    '|sultan kudarat|\bisulan\b|\btacurong\b' ||
    '|\bkoronadal\b|south cotabato' ||
    '|general santos|\bgensan\b|\bsarangani\b' ||
    '|\bbutuan\b|\bagusan\b|cabadbaran' ||
    '|\bsurigao\b|\bdinagat\b' ||
    '|\bbasilan\b|\bjolo\b|\bsulu\b' ||
    '|tawi-?tawi|\bbongao\b' ||
    '|\bmaguindanao\b|\bbarmm\b|mindanao'
  );

-- No structural changes beyond 0097 -- flo.v_stores_by_area already reads
-- the `area` column live, so improved coverage shows up automatically.
