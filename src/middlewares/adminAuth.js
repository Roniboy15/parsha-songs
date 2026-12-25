export function requireAdmin(req,res,next) {
  if (req.session?.isAdmin===true) return next();
  return res.status(res.locals.editor?403:401).json({error:"admin-unauthorized"});
}

export function requireStaff(req,res,next) {
  if (res.locals.isAdmin || res.locals.editor) return next();
  return res.status(401).json({error:"sign-in-required"});
}

export const attachAdminFlag=db=>async(req,res,next)=>{
  if (req.path.startsWith("/api/admin/")) res.set("Cache-Control","private, no-store");
  if (!["GET","HEAD","OPTIONS"].includes(req.method) && req.get("sec-fetch-site")==="cross-site")
    return res.sendStatus(403);
  res.locals.isAdmin=req.session?.isAdmin===true;
  if (req.session?.editorId && (req.path==="/" || req.path.startsWith("/api/"))) {
    res.locals.editor=await db.findEditor(req.session.editorId);
    if (!res.locals.editor) {
      delete req.session.editorId;
      if (req.method!=="GET" && !["/api/admin/login","/api/admin/logout"].includes(req.path)) return res.sendStatus(401);
    }
  }
  next();
};
