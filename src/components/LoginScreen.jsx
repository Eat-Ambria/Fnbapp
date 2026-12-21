// Ambria FnB — Login Screen
import React, { useState, useEffect } from "react";
import { C } from '../data/constants.js';
import { T } from '../data/translations.js';
import { K, type } from '../utils/theme.js';
import { ripple } from '../utils/ripple.js';
import { Icon, KButton } from './KitchenUI.jsx';
import { VENUE_OPTIONS } from '../data/staffData.js';
import { supabase } from '../lib/supabase.js';
import { isOfflineError } from '../lib/db.js';
import { safeArr } from '../utils/helpers.js';
import { staffAuthEmail, staffAuthPassword, classifyAuthError } from '../lib/staffAuth.js';

function LoginScreen({ empDb, onLogin, lang="en", forceLogoutMsg=null, onInstallApp=null }) {
  const T2 = s => T(s, lang);
  const [empId,  setEmpId]  = useState("");
  const [pin,    setPin]    = useState("");
  const [error,  setError]  = useState("");
  const [loading,setLoading]= useState(false);
  const [pendingEmp, setPendingEmp] = useState(null);
  const [venueOverride, setVenueOverride] = useState("");

  // This screen only ever renders when there's genuinely no active session
  // (App.jsx's boot check already confirmed that via supabase.auth.getSession()
  // before deciding to show it) -- GoTrue's own persisted session is what
  // keeps an ordinary reload logged in now, with nothing to restore here.
  // The one convenience worth keeping is pre-filling the last-used staff ID.
  useEffect(()=>{
    try{
      const rid = localStorage.getItem("ambria_emp_id");
      if(rid) setEmpId(rid.trim().toUpperCase());
    }catch(e){}
  },[]);

  function finalizeLogin(emp, venue) {
    const resolvedId = emp.id || emp.staffListId || emp.staff_id;
    const finalVenue = venue || emp.venue || "";
    if(venue) try{localStorage.setItem("ambria_venue_override",venue);}catch(e){}
    onLogin({...emp, id: resolvedId, staffListId: emp.staffListId || resolvedId, venue: finalVenue});
  }

  async function handleLogin(){
    setError(""); setLoading(true);
    try{
      const id  = empId.trim().toUpperCase();
      const pinVal = pin.trim();
      if(!id){setError("Employee ID not found.");setLoading(false);return;}
      if(!supabase){setError("Can't reach server — check connection and try again.");setLoading(false);return;}
      const { data, error } = await supabase.auth.signInWithPassword({ email: staffAuthEmail(id), password: staffAuthPassword(id, pinVal) });
      if(error){
        // GoTrue's own invalid_credentials response doesn't distinguish "no
        // such account" from "wrong PIN" either -- same anti-enumeration
        // posture as before. A genuine network failure, or GoTrue's per-IP
        // sign-in rate limit (all tablets at one venue share a NAT IP, so a
        // shift change can trip this), each get their own distinct message
        // so neither looks like a wrong PIN.
        const kind = classifyAuthError(error);
        setError(kind==='network' ? "Can't reach server — check connection and try again." : kind==='rate_limited' ? "Too many attempts — wait a minute and try again." : "Incorrect PIN.");
        setLoading(false);
        return;
      }
      // No `error` should always mean a real session came back, but this is
      // exactly the shape (silently falling through to `data.user.id` below)
      // that turned one flaky response into an uncaught TypeError and the
      // generic "Something went wrong" catch-all, with nothing in between to
      // say which step actually failed -- treat it as the same "try again"
      // case rather than crash.
      if(!data || !data.user){
        setError("Something went wrong signing you in — please try again.");
        setLoading(false);
        return;
      }
      let emp = safeArr(empDb).find(e => e.auth_user_id === data.user.id);
      if(!emp && supabase){
        // empDb can be stale (a brand-new hire's auth_user_id link arrives
        // as a realtime UPDATE after the row's own INSERT, and this device
        // may have missed it; or this is a first boot with an empty offline
        // cache) -- a miss here isn't necessarily "this account is broken,"
        // so confirm against the live table once before giving up. A network
        // blip on THIS specific call used to be indistinguishable from "no
        // matching row" -- silently falling through to "Account not set up
        // correctly" (wrong) or, if the fetch itself rejected outright,
        // straight into the generic catch-all below (confusing either way).
        try {
          const { data: liveRow, error: liveErr } = await supabase.from('staff').select('*').eq('auth_user_id', data.user.id).maybeSingle();
          if(liveErr && isOfflineError(liveErr)) throw liveErr;
          if(liveRow) emp = {...liveRow, staffListId: liveRow.staff_id};
        } catch(e) {
          setError("Can't reach server — check connection and try again.");
          setLoading(false);
          return;
        }
      }
      if(!emp){
        setError("Account not set up correctly. Contact an admin.");
        await supabase.auth.signOut({ scope: 'local' }).catch(()=>{});
        setLoading(false);
        return;
      }
      if(emp.is_active===false){
        setError("Account inactive. Contact manager.");
        await supabase.auth.signOut({ scope: 'local' }).catch(()=>{});
        setLoading(false);
        return;
      }
      try{ localStorage.setItem("ambria_emp_id", id); }catch(e){}
      // Section tablets get venue selection step
      if(emp.role?.startsWith("section_")){
        const savedVenue = localStorage.getItem("ambria_venue_override")||"";
        setVenueOverride(savedVenue||emp.venue||"");
        setPendingEmp(emp);
        setLoading(false);
        return;
      }
      finalizeLogin(emp);
      setLoading(false);
    }catch(e){
      console.error('[LoginScreen] handleLogin failed:', e);
      setError("Something went wrong — please try again.");
      setLoading(false);
    }
  }

  return (
    <div style={{minHeight:"100vh",background:`radial-gradient(ellipse at 30% 20%, #FDFCF9 0%, ${C.bg} 50%, #F0EDE6 100%)`,display:"flex",alignItems:"center",justifyContent:"center",position:"relative",overflow:"hidden"}}>
      {/* Background decorative elements */}
      <div style={{position:"absolute",top:"-20%",right:"-10%",width:500,height:500,borderRadius:"50%",background:"radial-gradient(circle, rgba(212,180,74,.06) 0%, transparent 70%)",pointerEvents:"none"}}/>
      <div style={{position:"absolute",bottom:"-15%",left:"-5%",width:400,height:400,borderRadius:"50%",background:"radial-gradient(circle, rgba(212,180,74,.05) 0%, transparent 70%)",pointerEvents:"none"}}/>

      <div className="fade-in-up" style={{background:`linear-gradient(160deg, #FFFFFF 0%, ${C.bg} 100%)`,borderRadius:24,padding:"48px 44px",width:400,boxShadow:`0 32px 80px rgba(0,0,0,.08), 0 0 1px ${C.glow}, inset 0 1px 0 rgba(255,255,255,.5)`,border:`1px solid ${C.border}`,position:"relative"}}>
        {/* Subtle top gold line */}
        <div style={{position:"absolute",top:0,left:"15%",right:"15%",height:1,background:`linear-gradient(90deg, transparent, ${C.gold}60, transparent)`}}/>

        {/* Logo */}
        <div style={{textAlign:"center",marginBottom:36}}>
          <div style={{width:64,height:64,borderRadius:16,background:`linear-gradient(135deg, ${C.gold}, #1A46C4)`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:28,fontWeight:700,color:"#fff",margin:"0 auto 16px",boxShadow:`0 8px 24px rgba(212,180,74,.25)`,letterSpacing:1,fontFamily:"var(--font-display)"}}>A</div>
          <div style={{fontSize:26,fontWeight:600,color:C.text,fontFamily:"var(--font-display)",letterSpacing:2}}>{T2("Ambria FnB Operations")}</div>
          <div style={{fontSize:12,color:C.muted,marginTop:6,letterSpacing:1.5,textTransform:"uppercase",fontWeight:500}}>{T2("F&B Kitchen Operations")}</div>
        </div>

        {/* Form */}
        {forceLogoutMsg&&<div className="fade-in" style={{background:"#FFF8E6",border:"1px solid #E8C94A",borderRadius:10,padding:"10px 14px",fontSize:12,color:"#8A6D00",marginBottom:18}}>{forceLogoutMsg}</div>}
        <div style={{marginBottom:18}}>
          <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:6,textTransform:"uppercase",letterSpacing:1.2}}>{T2("Employee ID")}</div>
          <input
            value={empId}
            onChange={e=>setEmpId(e.target.value.toUpperCase())}
            onKeyDown={e=>e.key==="Enter"&&handleLogin()}
            placeholder={T2("e.g. AM001")}
            style={{width:"100%",padding:"13px 16px",borderRadius:12,border:`1.5px solid ${error?C.red:C.border}`,fontSize:15,color:C.text,background:C.bg,outline:"none",boxSizing:"border-box"}}
          />
        </div>
        <div style={{marginBottom:22}}>
          <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:6,textTransform:"uppercase",letterSpacing:1.2}}>4-Digit PIN</div>
          <input
            type="password"
            value={pin}
            onChange={e=>setPin(e.target.value.replace(/\D/g,"").slice(0,4))}
            onKeyDown={e=>e.key==="Enter"&&handleLogin()}
            placeholder={T2("••••")}
            maxLength={4}
            style={{width:"100%",padding:"13px 16px",borderRadius:12,border:`1.5px solid ${error?C.red:C.border}`,fontSize:20,color:C.text,background:C.bg,outline:"none",boxSizing:"border-box",letterSpacing:8}}
          />
        </div>

        {error&&<div className="fade-in" style={{background:C.redBg,border:`1px solid ${C.redBorder}`,borderRadius:10,padding:"10px 14px",fontSize:12,color:C.red,marginBottom:16}}>{error}</div>}

        <button
          onClick={handleLogin}
          disabled={loading||!empId||pin.length<4}
          style={{width:"100%",marginTop:24,padding:"14px",borderRadius:14,background:(!empId||pin.length<4)?C.border:`linear-gradient(135deg, ${C.gold}, #1A46C4)`,color:(!empId||pin.length<4)?C.muted:"#fff",border:"none",fontSize:15,fontWeight:700,cursor:(!empId||pin.length<4)?"not-allowed":"pointer",fontFamily:"var(--font-display)",letterSpacing:1.5,boxShadow:(!empId||pin.length<4)?"none":`0 4px 16px rgba(212,180,74,.3)`}}>
          {loading?T2("Signing in…"):T2("Sign In →")}
        </button>

        {/* Only when this browser can actually install the app (App.jsx passes
            null once installed / when there is no way to) — see InstallApp.jsx. */}
        {onInstallApp&&(
          <button type="button" onClick={onInstallApp} onPointerDown={ripple} className="kh-rip"
            style={{width:"100%",marginTop:12,padding:"11px 14px",borderRadius:14,background:"transparent",border:`1px solid ${C.border}`,color:C.text,
              fontSize:13.5,fontWeight:600,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",gap:8}}>
            <Icon name="download" size={16} strokeWidth={1.9}/>{T2("Install app on this device")}
          </button>
        )}

        <div style={{textAlign:"center",marginTop:20,fontSize:11,color:C.faint,letterSpacing:.5}}>
          Ambria Cuisines · Get Your Venue Events Pvt Ltd
        </div>

      </div>

      {/* Venue selection overlay for section tablets */}
      {pendingEmp&&(
        // Same dialog language as the rest of the app: brand plate ground, the
        // deep-green badge, a serif title and brand-green selection — not the
        // gold-on-white card with a blue gradient button it used to be.
        <div className="kh-scope" style={{position:"fixed",inset:0,zIndex:9999,background:K.modalScrim,display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
          <div className="kh-modal-card kh-cardart" style={{backgroundColor:K.surface,borderRadius:K.modalRadius,padding:"28px 26px 24px",maxWidth:440,width:"100%",border:`1px solid ${K.modalLine}`,boxShadow:K.shadowLift}}>
            <div style={{display:"flex",gap:14,alignItems:"center",marginBottom:20}}>
              <span style={{width:46,height:46,borderRadius:15,flexShrink:0,background:K.hdrBadge,color:K.hdrBadgeIcon,
                display:"flex",alignItems:"center",justifyContent:"center"}}>
                <Icon name="building" size={22} strokeWidth={1.85}/>
              </span>
              <div style={{minWidth:0}}>
                <div style={{...type.sectionHead,fontSize:21,color:K.hdrTitle}}>{T2("Select Venue")}</div>
                <div style={{fontSize:12.5,color:K.hdrMeta,marginTop:1}}>{T2("Where is this tablet located today?")}</div>
              </div>
            </div>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:18}}>
              {VENUE_OPTIONS.map(v=>{
                const on = venueOverride===v;
                return (
                  <button key={v} onClick={()=>setVenueOverride(v)} onPointerDown={ripple}
                    className={"kh-pickrow kh-rip"+(on?" is-on":"")}
                    style={{display:"flex",alignItems:"center",gap:9,padding:"14px 13px",borderRadius:K.rMd,cursor:"pointer",textAlign:"left",
                      transition:"background .16s ease, border-color .16s ease",
                      background:on?K.brandBg:K.surface,border:`1px solid ${on?K.brandBorder:K.line}`}}>
                    <span style={{width:20,height:20,borderRadius:6,flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",
                      border:`1.5px solid ${on?K.brand:K.lineStrong}`,background:on?K.brand:K.surface,color:"#fff"}}>
                      {on&&<Icon name="check" size={12} strokeWidth={2.6}/>}
                    </span>
                    <span style={{fontSize:13.5,fontWeight:on?700:500,color:on?K.brand:K.text,minWidth:0,overflowWrap:"anywhere"}}>{v}</span>
                  </button>
                );
              })}
            </div>
            <div style={{display:"flex",gap:10,justifyContent:"flex-end"}}>
              <KButton variant="ghost" onClick={()=>{
                // signInWithPassword already established a real session by
                // this point -- "Back" must actually end it (scope:'local',
                // this device only), or the next reload silently auto-logs
                // this tablet in as whoever was picking a venue, with login
                // never having been completed.
                if(supabase) supabase.auth.signOut({ scope: 'local' }).catch(()=>{});
                setPendingEmp(null);setVenueOverride("");
              }} style={{padding:"11px 22px",borderRadius:14}}>
                {T2("Back")}
              </KButton>
              <KButton variant="brand" icon="chevronR" disabled={!venueOverride}
                onClick={venueOverride?()=>finalizeLogin(pendingEmp,venueOverride):undefined}
                style={{padding:"11px 22px",borderRadius:14,flexDirection:"row-reverse"}}>
                {T2("Continue")}
              </KButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export { LoginScreen };
