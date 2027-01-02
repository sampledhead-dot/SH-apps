package android.content; public class Context { public static final String AUDIO_SERVICE="audio"; static final java.util.Map<String,Object> M=new java.util.concurrent.ConcurrentHashMap<>();
 public Object getSystemService(String s){return null;} public Context getApplicationContext(){return this;}
 public SharedPreferences getSharedPreferences(String n,int m){return new SharedPreferences(){ public int getInt(String k,int d){Object v=M.get(k);return v==null?d:(Integer)v;} public boolean getBoolean(String k,boolean d){Object v=M.get(k);return v==null?d:(Boolean)v;}
  public Editor edit(){return new Editor(){public Editor putInt(String k,int v){M.put(k,v);return this;} public void apply(){}};}};} }
