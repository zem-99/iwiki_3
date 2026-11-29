import ctypes as c
from ctypes.util import find_library
from pathlib import Path
import shutil
import os

from PIL import Image

class HeifError(c.Structure):
    _fields_=[("code",c.c_int),("subcode",c.c_int),("message",c.c_char_p)]

def bind(name,args,result):
    api=getattr(library,name)
    api.argtypes=args
    api.restype=result
    return api

if os.name == "nt":
    home = Path(shutil.which("heif-convert")).parent
    with os.add_dll_directory(str(home)):
        library = c.CDLL(str(home / "heif.dll"))
else:
    library = c.CDLL(find_library("heif") or "libheif.so.1")
ptr=c.c_void_p
int_ref=c.POINTER(c.c_int)
alloc=bind("heif_context_alloc",[],ptr)
free=bind("heif_context_free",[ptr],None)
read=bind("heif_context_read_from_memory_without_copy",[ptr,ptr,c.c_size_t,ptr],HeifError)
count=bind("heif_context_get_number_of_top_level_images",[ptr],c.c_int)
get_primary=bind("heif_context_get_primary_image_handle",[ptr,c.POINTER(ptr)],HeifError)
release_handle=bind("heif_image_handle_release",[ptr],None)
decode=bind("heif_decode_image",[ptr,c.POINTER(ptr),c.c_int,c.c_int,ptr],HeifError)
release_image=bind("heif_image_release",[ptr],None)
width=bind("heif_image_get_width",[ptr,c.c_int],c.c_int)
height=bind("heif_image_get_height",[ptr,c.c_int],c.c_int)
ispe_width=bind("heif_image_handle_get_ispe_width",[ptr],c.c_int)
ispe_height=bind("heif_image_handle_get_ispe_height",[ptr],c.c_int)
plane=bind("heif_image_get_plane_readonly",[ptr,c.c_int,int_ref],ptr)

def check(result):
    if result.code:
        raise ValueError(result.message.decode("utf-8",errors="replace"))

def read_primary(content):
    buffer=c.create_string_buffer(content)
    context=alloc()
    handle,image=ptr(),ptr()
    try:
        check(read(context,buffer,len(content),None))
        check(get_primary(context,c.byref(handle)))
        raw=(ispe_width(handle),ispe_height(handle))
        if raw[0] * raw[1] > 40_000_000:
            raise ValueError("Image dimensions too large")
        check(decode(handle,c.byref(image),1,10,None))
        size=(width(image,10),height(image,10))
        if min(size) <= 0 or size[0] * size[1] > 40_000_000:
            raise ValueError("Image dimensions too large")
        stride=c.c_int()
        pixels=plane(image,10,c.byref(stride))
        rgb=Image.frombytes("RGB",size,c.string_at(pixels,size[1]*stride.value),
                            "raw","RGB",stride.value,1)
        return rgb
    finally:
        if image:
            release_image(image)
        if handle:
            release_handle(handle)
        free(context)
