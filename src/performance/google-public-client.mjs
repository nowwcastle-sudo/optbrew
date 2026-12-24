// Release-maintained, public native client identity only. Set after Google verifies the public app and real consent/read acceptance passes.
// Never distribute the private developer test client, a web-app secret, refresh credentials, or access tokens.
const approvedPublicApplication=null;
const expectedScopes=['https://www.googleapis.com/auth/webmasters.readonly','https://www.googleapis.com/auth/analytics.readonly'];
export function publicGoogleClientConfig(app=approvedPublicApplication){
 if(app?.status!=='verified'||typeof app.client_id!=='string'||!/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/.test(app.client_id)||
  !Array.isArray(app.scopes)||app.scopes.length!==expectedScopes.length||!expectedScopes.every(scope=>app.scopes.includes(scope))||
  Object.keys(app).some(key=>!['status','client_id','scopes'].includes(key))){
  throw new Error('Optbrew public Google connection is not available until app verification. Use an official aggregate export, or an approved developer test client.');
 }
 return {installed:{client_id:app.client_id}};
}
