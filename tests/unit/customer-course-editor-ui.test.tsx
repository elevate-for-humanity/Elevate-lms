import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Sample from '@/apps/marketing/app/apps/course-builder/CourseBuilderSample';
import Editor from '@/apps/marketing/app/apps/course-builder/CustomerCourseEditor';
afterEach(()=>{cleanup();vi.unstubAllGlobals();window.history.replaceState({},'','/');});
it('shows an immediate sample, lets a visitor edit and preview, and gives real answer feedback without login or generation',()=>{
 const fetchMock=vi.fn();vi.stubGlobal('fetch',fetchMock);render(<Sample/>);
 expect(screen.getByRole('heading',{name:'Turn a topic into a learning objective'})).toBeInTheDocument();
 fireEvent.click(screen.getByLabelText('Understand planning.'));expect(screen.getByRole('status')).toHaveTextContent('Try again');
 fireEvent.click(screen.getByLabelText('Given a sample schedule, identify two conflicts and propose a correction.'));expect(screen.getByRole('status')).toHaveTextContent('Correct.');
 fireEvent.click(screen.getByRole('button',{name:'Edit sample lesson'}));
 fireEvent.change(screen.getByLabelText('Lesson title'),{target:{value:'My teaching sample'}});
 fireEvent.change(screen.getByLabelText('Teaching content'),{target:{value:'My smooth, complete lesson content.'}});
 fireEvent.click(screen.getByRole('button',{name:'Preview sample lesson'}));
 expect(screen.getByRole('heading',{name:'My teaching sample'})).toBeInTheDocument();expect(screen.getByText('My smooth, complete lesson content.')).toBeInTheDocument();expect(fetchMock).not.toHaveBeenCalled();
});
it('saves a customer draft, resumes it after a remount, and retains unsaved text on a conflicting save',async()=>{
 let course:any=null;let conflict=false;
 const calls:any[]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:string,options?:RequestInit)=>{
   if(options?.method==='POST'){
    const body=JSON.parse(String(options.body));calls.push(body);
    if(conflict)return Response.json({error:'This course changed in another session. Reload before saving; your text is still here.'},{status:409});
    course={id:body.id,title:body.title,description:body.description,version:1,status:'draft',review_status:'draft'};
    return Response.json({courseId:course.id,itemId:course.id,version:1});
   }
   return Response.json(url.includes('?courseId=')?{course,modules:[],lessons:[]}:{courses:course?[course]:[]});
 }));
 render(<Editor/>);await waitFor(()=>expect(screen.getByRole('button',{name:'New course'})).toBeEnabled());
 fireEvent.click(screen.getByRole('button',{name:'New course'}));fireEvent.change(screen.getByLabelText('Title'),{target:{value:'My customer course'}});
 fireEvent.change(screen.getByLabelText('Course description'),{target:{value:'A complete teaching plan'}});
 fireEvent.click(screen.getByRole('button',{name:'Save draft'}));await screen.findByRole('status');
 expect(calls[0]).toMatchObject({action:'create-course',title:'My customer course'});expect(calls[0]).not.toHaveProperty('org_id');
 cleanup();render(<Editor/>);await waitFor(()=>expect(screen.getByLabelText('Title')).toHaveValue('My customer course'));
 expect(screen.getByLabelText('Course description')).toHaveValue('A complete teaching plan');
 conflict=true;fireEvent.change(screen.getByLabelText('Title'),{target:{value:'Keep my unsaved revision'}});
 fireEvent.click(screen.getByRole('button',{name:'Save draft'}));await screen.findByRole('alert');
 expect(screen.getByLabelText('Title')).toHaveValue('Keep my unsaved revision');expect(screen.getByRole('button',{name:'New course'})).toBeDisabled();
});
