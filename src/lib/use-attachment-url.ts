import { useEffect, useState } from 'react';
import { getSessionToken } from './session';

type AttachmentResult = {source:string;url:string;error:string;embeddable:boolean};
const empty = (source = ''): AttachmentResult => ({source,url:'',error:'',embeddable:false});

// Never place session tokens in a URL. Protected attachments are fetched with
// the authorization header, then displayed through a short-lived local blob.
// `embeddable` is true only for content whose type this app verified (our own
// files or validated data: URLs). External https links are user-supplied pages
// and must only be opened in a new tab, never framed inside the app.
export function useAttachmentUrl(source?: string) {
  const [result,setResult] = useState<AttachmentResult>(empty());
  useEffect(()=>{
    const controller = new AbortController();
    let objectUrl = '';
    setResult(empty(source || ''));
    if (!source) return;
    if (!source.startsWith('/api/files/')) {
      const external = /^https:\/\//i.test(source);
      const inline = /^data:(application\/pdf|image\/(png|jpeg));base64,/i.test(source);
      setResult({source,url:external || inline ? source : '',error:external || inline ? '' : 'Unsupported attachment link',embeddable:inline});
      return;
    }
    void fetch(source,{headers:{authorization:'Bearer '+getSessionToken()},signal:controller.signal,cache:'no-store'})
      .then(async response=>{
        if (!response.ok) throw new Error('Attachment is unavailable or access is denied.');
        const blob = await response.blob();
        if (!['application/pdf','image/png','image/jpeg'].includes(blob.type)) throw new Error('Unsupported attachment type');
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setResult({source,url:objectUrl,error:'',embeddable:true});
      }).catch(error=>{
        if (!controller.signal.aborted) setResult({...empty(source),error:error.message});
      });
    return ()=>{controller.abort();if(objectUrl) URL.revokeObjectURL(objectUrl);};
  },[source]);
  return result.source===source ? result : empty(source || '');
}
