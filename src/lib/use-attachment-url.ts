import { useEffect, useState } from 'react';
import { getSessionToken } from './session';

// Never place session tokens in a URL. Protected attachments are fetched with
// the authorization header, then displayed through a short-lived local blob.
export function useAttachmentUrl(source?: string) {
  const [result,setResult] = useState({source:'',url:'',error:''});
  useEffect(()=>{
    const controller = new AbortController();
    let objectUrl = '';
    setResult({source:source || '',url:'',error:''});
    if (!source) return;
    if (!source.startsWith('/api/files/')) {
      const safe = /^https:\/\//i.test(source) || /^data:(application\/pdf|image\/(png|jpeg));base64,/i.test(source);
      setResult({source,url:safe ? source : '',error:safe ? '' : 'Unsupported attachment link'});
      return;
    }
    void fetch(source,{headers:{authorization:'Bearer '+getSessionToken()},signal:controller.signal,cache:'no-store'})
      .then(async response=>{
        if (!response.ok) throw new Error('Attachment is unavailable or access is denied.');
        const blob = await response.blob();
        if (!['application/pdf','image/png','image/jpeg'].includes(blob.type)) throw new Error('Unsupported attachment type');
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setResult({source,url:objectUrl,error:''});
      }).catch(error=>{
        if (!controller.signal.aborted) setResult({source,url:'',error:error.message});
      });
    return ()=>{controller.abort();if(objectUrl) URL.revokeObjectURL(objectUrl);};
  },[source]);
  return result.source===source ? result : {source:source || '',url:'',error:''};
}
