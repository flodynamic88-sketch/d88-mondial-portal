-- ============================================================================
-- Mercury: "Stores by Area" -- backfill fix: \b is NOT a word boundary in
-- PostgreSQL regex.
-- ============================================================================
-- Migration 0098 used \b (e.g. '\bilagan\b') intending a regex word-boundary,
-- copying common PCRE/Perl-regex habit. PostgreSQL's regex engine (POSIX ARE)
-- does NOT treat \b that way -- \b there is a character-entry escape for the
-- literal backspace control character. So every alternation using \b never
-- matched anything (confirmed live: 'ILAGAN MAHARLIKA' ~* '\bilagan\b' is
-- false, '\yilagan\y' is true). Only the handful of 0098 keywords written
-- without \b actually matched -- which is why Luzon North only picked up 15
-- rows instead of the expected majority of NCR-adjacent-province branches.
--
-- Fix: same keyword lists as 0098, with \b replaced by \y (PostgreSQL's
-- actual word-boundary constraint escape), plus a few extra keywords spotted
-- in the still-unclassified sample (CAGAYAN standalone, TUMAUINI, GMA,
-- bare SAN FERNANDO). Still only fills area where NULL -- never overwrites
-- manual tags, same fallback as 0097/0098.
-- ============================================================================

update flo.branches
set area = 'NCR'
where area is null
  and (coalesce(branch_name, '') || ' ' || coalesce(delivery_address, '')) ~* (
    'ncr|metro ?manila|national capital' ||
    '|manila|quezon ?city|\yqc\y|makati|pasig|taguig|caloocan|pasay' ||
    '|para(ñ|n)aque|las pi(ñ|n)as|muntinlupa|marikina|valenzuela|malabon' ||
    '|navotas|san juan|mandaluyong|pateros' ||
    '|ermita|malate|intramuros|binondo|quiapo|\ytondo\y|sampaloc|sta\.? ?mesa' ||
    '|pandacan|\ypaco\y|port ?area|novaliches|fairview|commonwealth|\ycubao\y' ||
    '|diliman|katipunan|\ylibis\y|ortigas|\ybgc\y|bonifacio global city|mckinley' ||
    '|alabang|acropolis'
  );

update flo.branches
set area = 'Luzon North'
where area is null
  and (coalesce(branch_name, '') || ' ' || coalesce(delivery_address, '')) ~* (
    'ilocos norte|ilocos sur|\ylaoag\y|\ybatac\y|\yvigan\y|\ycandon\y' ||
    '|la union|san fernando city|\ybauang\y|\yagoo\y|san fernando' ||
    '|pangasinan|\ydagupan\y|urdaneta|alaminos|lingayen|binmaley|calasiao' ||
    '|cagayan valley|\ytuguegarao\y|\yaparri\y|\ycagayan\y|\ytumauini\y' ||
    '|\yisabela\y|\yilagan\y|cauayan|santiago' ||
    '|nueva vizcaya|\ysolano\y|bayombong' ||
    '|\yquirino\y|\ybatanes\y' ||
    '|\ypampanga\y|\yangeles\y|san fernando pampanga|mabalacat' ||
    '|\ytarlac\y|concepcion tarlac' ||
    '|\yzambales\y|olongapo|\yiba\y' ||
    '|\ybataan\y|\ybalanga\y|\ymariveles\y|dinalupihan|\yorani\y' ||
    '|\ybulacan\y|\ymalolos\y|meycauayan|\ymarilao\y|sta\.? ?maria|baliwag|\ybocaue\y|\ypulilan\y|\yplaridel\y' ||
    '|nueva ecija|cabanatuan|\ygapan\y|san jose nueva ecija|\ypalayan\y' ||
    '|\yaurora\y|\ybaler\y' ||
    '|\ybenguet\y|\ybaguio\y|la trinidad' ||
    '|mountain province|\yifugao\y|\yapayao\y|\ykalinga\y|\yabra\y|\ycar\y'
  );

update flo.branches
set area = 'Luzon South'
where area is null
  and (coalesce(branch_name, '') || ' ' || coalesce(delivery_address, '')) ~* (
    '\ycavite\y|dasmarinas|\ybacoor\y|\yimus\y|general trias|tagaytay|trece martires|\ykawit\y|\ysilang\y|\ynaic\y|\ytanza\y|\ygma\y' ||
    '|\ylaguna\y|calamba|sta\.? ?rosa|\ybinan\y|san pablo|los banos|cabuyao|sta\.? ?cruz laguna' ||
    '|batangas|\ylipa\y|\ytanauan\y|sto\.? ?tomas|nasugbu|lemery' ||
    '|\yrizal\y|antipolo|\ycainta\y|\ytaytay\y|\yangono\y|binangonan|montalban|san mateo rizal' ||
    '|\yquezon\y|\ylucena\y|\ytayabas\y|candelaria|\ysariaya\y|\ylucban\y' ||
    '|oriental mindoro|occidental mindoro|\ycalapan\y|puerto galera|san jose mindoro|\ymamburao\y' ||
    '|marinduque|\yboac\y' ||
    '|\yromblon\y|\yodiongan\y' ||
    '|\ypalawan\y|puerto princesa|\ycoron\y|el nido' ||
    '|camarines norte|\ydaet\y' ||
    '|camarines sur|\ynaga\y|\yiriga\y|\ypili\y' ||
    '|\yalbay\y|legazpi|\ytabaco\y|\ydaraga\y|\yligao\y' ||
    '|sorsogon|\ybulan\y' ||
    '|catanduanes|\yvirac\y' ||
    '|\ymasbate\y'
  );

update flo.branches
set area = 'Visayas'
where area is null
  and (coalesce(branch_name, '') || ' ' || coalesce(delivery_address, '')) ~* (
    '\yaklan\y|\ykalibo\y|boracay|\ymalay\y' ||
    '|antique|san jose antique' ||
    '|\ycapiz\y|roxas city' ||
    '|\yiloilo\y|\yoton\y|\ypavia\y|\yjaro\y' ||
    '|negros occidental|\ybacolod\y|\ybago\y|talisay negros|\ysilay\y|\ycadiz\y' ||
    '|\yguimaras\y|\yjordan\y' ||
    '|\ycebu\y|\ymandaue\y|lapu-?lapu|toledo cebu|\ydanao\y|consolacion|\ycarcar\y' ||
    '|\ybohol\y|tagbilaran|\ypanglao\y' ||
    '|negros oriental|dumaguete|\ybais\y|\ytanjay\y' ||
    '|\ysiquijor\y' ||
    '|\yleyte\y|\ytacloban\y|\yormoc\y|\ypalo\y|tanauan leyte' ||
    '|southern leyte|\ymaasin\y' ||
    '|\ysamar\y|catbalogan|calbayog|borongan' ||
    '|\ybiliran\y|\ynaval\y'
  );

update flo.branches
set area = 'Mindanao'
where area is null
  and (coalesce(branch_name, '') || ' ' || coalesce(delivery_address, '')) ~* (
    'zamboanga|\ypagadian\y|\ydipolog\y' ||
    '|cagayan de oro|\yozamiz\y|\ygingoog\y|oroquieta|\ytangub\y' ||
    '|\ybukidnon\y|malaybalay|\yvalencia\y' ||
    '|\yiligan\y|\ymarawi\y|\ylanao\y' ||
    '|\ydavao\y|\ytagum\y|\ypanabo\y|\ydigos\y|\ymati\y|\ysamal\y' ||
    '|\ycotabato\y|\ykidapawan\y|\ymidsayap\y' ||
    '|sultan kudarat|\yisulan\y|\ytacurong\y' ||
    '|\ykoronadal\y|south cotabato' ||
    '|general santos|\ygensan\y|\ysarangani\y' ||
    '|\ybutuan\y|\yagusan\y|cabadbaran' ||
    '|\ysurigao\y|\ydinagat\y' ||
    '|\ybasilan\y|\yjolo\y|\ysulu\y' ||
    '|tawi-?tawi|\ybongao\y' ||
    '|\ymaguindanao\y|\ybarmm\y|mindanao'
  );

-- No structural changes -- flo.v_stores_by_area already reads `area` live.
