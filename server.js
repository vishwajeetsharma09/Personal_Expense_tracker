const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { Pool } = require('pg');

const app = express();
app.use(helmet());
const allowedOrigins = (process.env.ALLOWED_ORIGIN || '').split(',').map(x => x.trim()).filter(Boolean);
app.use(cors({ origin: allowedOrigins, credentials: true, allowedHeaders: ['Content-Type', 'x-api-key'] }));
app.use(express.json({ limit: '32kb' }));

const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_URL && !process.env.DATABASE_URL.includes('localhost') ? { rejectUnauthorized: false } : false });
const categories = ['Food','Room Rent','Travel','Groceries','Shopping','Bills','Health','Other'];
const payments = ['UPI','Cash','Card','Bank','Other'];

const crypto = require('crypto');
const SESSION_COOKIE = 'expense_session';
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
function safeEqual(a,b) {
  const x=Buffer.from(String(a||'')), y=Buffer.from(String(b||''));
  return x.length===y.length && crypto.timingSafeEqual(x,y);
}
function cookieValue(req,name) {
  const raw=req.headers.cookie||'';
  for (const part of raw.split(';')) {
    const i=part.indexOf('=');
    if(i>0 && part.slice(0,i).trim()===name) return decodeURIComponent(part.slice(i+1).trim());
  }
  return '';
}
function signSession(payload) {
  const body=Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig=crypto.createHmac('sha256',process.env.SESSION_SECRET).update(body).digest('base64url');
  return body+'.'+sig;
}
function validSession(req) {
  try {
    if(!process.env.SESSION_SECRET) return false;
    const token=cookieValue(req,SESSION_COOKIE), parts=token.split('.');
    if(parts.length!==2) return false;
    const expected=crypto.createHmac('sha256',process.env.SESSION_SECRET).update(parts[0]).digest('base64url');
    if(!safeEqual(parts[1],expected)) return false;
    const payload=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));
    return payload.exp>Date.now();
  } catch { return false; }
}
function requireSameOrigin(req,res,next) {
  const origin=req.get('origin');
  if(!origin || !allowedOrigins.includes(origin)) return res.status(403).json({error:'Origin not allowed'});
  next();
}
app.post('/auth/login', requireSameOrigin, (req,res) => {
  const password=process.env.APP_PASSWORD;
  if(!password || !process.env.SESSION_SECRET) return res.status(503).json({error:'Dashboard login is not configured'});
  if(!safeEqual(req.body && req.body.password,password)) return res.status(401).json({error:'Incorrect dashboard password'});
  const token=signSession({exp:Date.now()+SESSION_MS});
  res.cookie(SESSION_COOKIE,token,{httpOnly:true,secure:true,sameSite:'none',maxAge:SESSION_MS,path:'/'});
  res.json({success:true,expiresInDays:30});
});
app.get('/auth/session',(req,res)=>res.json({authenticated:validSession(req)}));
app.post('/auth/logout',requireSameOrigin,(req,res)=>{
  res.clearCookie(SESSION_COOKIE,{httpOnly:true,secure:true,sameSite:'none',path:'/'});
  res.json({success:true});
});
function auth(req,res,next) {
  if(validSession(req)) return next();
  const expected = process.env.API_KEY;
  if (!expected) return res.status(503).json({ error: 'API key is not configured' });
  const supplied = (req.get('x-api-key') || '').trim();
  if (!safeEqual(supplied,expected)) return res.status(401).json({ error: 'Unauthorized' });
  next();
}
function validDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)); }

app.get('/health', async (_req,res) => {
  try { await pool.query('SELECT 1'); res.json({ok:true,database:'connected'}); }
  catch (e) { res.status(503).json({ok:false,database:'unavailable'}); }
});
app.get('/openapi.json', (_req,res) => res.json({
  openapi:'3.1.0',info:{title:'Personal Expense Tracker API',version:'1.0.0',description:'Add and query the owner’s personal expenses. Always ask for confirmation if amount or date is unclear.'},
  servers:[{url:process.env.PUBLIC_URL || ''}],
  components:{securitySchemes:{ApiKeyAuth:{type:'apiKey',in:'header',name:'x-api-key'}}},
  security:[{ApiKeyAuth:[]}],
  paths:{
    '/api/expenses':{
      get:{operationId:'listExpenses',summary:'List expenses',parameters:[{name:'from',in:'query',schema:{type:'string',format:'date'}},{name:'to',in:'query',schema:{type:'string',format:'date'}},{name:'category',in:'query',schema:{type:'string'}}],responses:{'200':{description:'Expense list'}}},
      post:{operationId:'addExpense',summary:'Add one expense',requestBody:{required:true,content:{'application/json':{schema:{type:'object',required:['amount','category','date'],properties:{amount:{type:'number',exclusiveMinimum:0},category:{type:'string',enum:categories},description:{type:'string'},date:{type:'string',format:'date'},payment:{type:'string',enum:payments}}}}}},responses:{'201':{description:'Saved expense'}}}
    },
    '/api/summary':{get:{operationId:'getExpenseSummary',summary:'Get expense totals by today, month, and all time',responses:{'200':{description:'Summary totals'}}}}
  }
}));
app.use('/api', auth);
app.get('/api/expenses', async (req,res) => {
  try {
    const {from,to,category}=req.query; const where=[]; const values=[];
    if(from){if(!validDate(from))return res.status(400).json({error:'Invalid from date'});values.push(from);where.push('expense_date >= $'+values.length)}
    if(to){if(!validDate(to))return res.status(400).json({error:'Invalid to date'});values.push(to);where.push('expense_date <= $'+values.length)}
    if(category){values.push(category);where.push('category = $'+values.length)}
    const q='SELECT id, amount, category, description, expense_date AS date, payment, created_at FROM expenses '+(where.length?'WHERE '+where.join(' AND '):'')+' ORDER BY expense_date DESC, id DESC LIMIT 500';
    const result=await pool.query(q,values);res.json({expenses:result.rows});
  } catch(e){console.error(e);res.status(500).json({error:'Could not load expenses'});}
});
app.post('/api/expenses', async (req,res) => {
  try {
    const {amount,category,description='',date,payment='Other'}=req.body||{};
    if(typeof amount!=='number'||!Number.isFinite(amount)||amount<=0)return res.status(400).json({error:'amount must be a positive number'});
    if(!categories.includes(category))return res.status(400).json({error:'Invalid category'});
    if(!validDate(date))return res.status(400).json({error:'date must be YYYY-MM-DD'});
    if(!payments.includes(payment))return res.status(400).json({error:'Invalid payment method'});
    if(typeof description!=='string'||description.length>300)return res.status(400).json({error:'description must be under 300 characters'});
    const result=await pool.query('INSERT INTO expenses(amount,category,description,expense_date,payment) VALUES($1,$2,$3,$4,$5) RETURNING id,amount,category,description,expense_date AS date,payment,created_at',[amount,category,description.trim(),date,payment]);
    res.status(201).json({success:true,expense:result.rows[0]});
  } catch(e){console.error(e);res.status(500).json({error:'Could not save expense'});}
});
app.get('/api/summary', async (_req,res) => {
  try {
    const result=await pool.query(`SELECT
      COALESCE(SUM(amount) FILTER (WHERE expense_date=CURRENT_DATE),0) AS today,
      COALESCE(SUM(amount) FILTER (WHERE date_trunc('month',expense_date)=date_trunc('month',CURRENT_DATE)),0) AS this_month,
      COALESCE(SUM(amount),0) AS all_time
      FROM expenses`);
    const byCategory=await pool.query('SELECT category,COALESCE(SUM(amount),0) AS total FROM expenses WHERE date_trunc(\'month\',expense_date)=date_trunc(\'month\',CURRENT_DATE) GROUP BY category ORDER BY total DESC');
    res.json({...result.rows[0],byCategory:byCategory.rows});
  } catch(e){console.error(e);res.status(500).json({error:'Could not load summary'});}
});
app.use((err,_req,res,_next)=>{console.error(err);res.status(400).json({error:'Invalid request'});});
const port=Number(process.env.PORT)||10000;

// Start listening immediately so Render can detect the web-service port even
// while PostgreSQL is temporarily unavailable. Database readiness is reported
// separately by /health; expense endpoints will return an error until DB works.
const server = app.listen(port, '0.0.0.0', () => {
  console.log('Expense API listening on ' + port);
});

const schemaSql = `CREATE TABLE IF NOT EXISTS expenses (
  id BIGSERIAL PRIMARY KEY,
  amount NUMERIC(12,2) NOT NULL CHECK(amount>0),
  category TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  expense_date DATE NOT NULL,
  payment TEXT NOT NULL DEFAULT 'Other',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`;

async function initializeDatabase() {
  try {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL is not configured');
    }
    await pool.query(schemaSql);
    console.log('PostgreSQL connected and expenses table is ready');
  } catch (e) {
    // Never log DATABASE_URL or credentials.
    let host = 'unavailable';
    try { host = new URL(process.env.DATABASE_URL).hostname; } catch {}
    console.error('Database initialization failed; host=' + host + '; code=' + (e.code || 'CONFIG_ERROR'));
    setTimeout(initializeDatabase, 30000).unref();
  }
}

initializeDatabase();

process.on('SIGTERM', () => {
  server.close(() => pool.end().finally(() => process.exit(0)));
});