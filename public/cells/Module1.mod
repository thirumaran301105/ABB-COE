MODULE Module1
    CONST robtarget Home:=[[-61.245179027,-66.766,776.022524269],[0.325568155,0,0.945518575,0],[-1,0,-1,0],[9E+09,9E+09,9E+09,9E+09,9E+09,9E+09]];
    CONST robtarget Mid_Right:=[[-61.245113066,64.100753572,776.022537848],[0.325568214,0.000000004,0.945518555,0.000000011],[0,-1,0,0],[9E+09,9E+09,9E+09,9E+09,9E+09,9E+09]];
    CONST robtarget Target_10:=[[-16.180125711,-36.996421419,0.000225249],[0.256957001,0.757761965,-0.514033141,0.309095187],[0,0,0,0],[9E+09,9E+09,9E+09,9E+09,9E+09,9E+09]];
    CONST robtarget Target_20:=[[-172.915125711,-36.996421419,0.000225249],[0.256957001,0.757761965,-0.514033141,0.309095187],[0,0,0,0],[9E+09,9E+09,9E+09,9E+09,9E+09,9E+09]];
    CONST robtarget Target_30:=[[-308.179125711,-36.996421419,0.000225249],[0.256957001,0.757761965,-0.514033141,0.309095187],[0,0,0,0],[9E+09,9E+09,9E+09,9E+09,9E+09,9E+09]];
    CONST robtarget Target_40:=[[-487.776125711,-36.996421419,0.000225249],[0.256957001,0.757761965,-0.514033141,0.309095187],[0,0,0,0],[9E+09,9E+09,9E+09,9E+09,9E+09,9E+09]];
    CONST robtarget Target_50:=[[-61.245113066,64.100753572,776.022537848],[0.325568214,0.000000004,0.945518555,0.000000011],[0,-1,0,0],[9E+09,9E+09,9E+09,9E+09,9E+09,9E+09]];
    !***********************************************************
    !
    ! Module:  Module1
    !
    ! Description:
    !   <Insert description here>
    !
    ! Author: ABBRobotStudio_004
    !
    ! Version: 1.0
    !
    !***********************************************************
    
    
    !***********************************************************
    !
    ! Procedure main
    !
    !   This is the entry point of your program
    !
    !***********************************************************
    PROC main()
        Path_10;
        !Add your code here
    ENDPROC
    PROC Path_10()
        !SetDO Clr_TCP,0;
        !SetDO Clr_TCP,1;
        MoveL Home,v1000,fine,tWeldGun\WObj:=Workobject_1;
        MoveL Mid_Right,v1000,fine,tWeldGun\WObj:=Workobject_1;
        MoveL Target_10,v1000,fine,tWeldGun\WObj:=Workobject_1;
        WaitTime 1;
        Setdo Hide_arc,0;
        Setdo Show_arc,1;
        SetDO Trace_off,0;
        SetDO Trace_on,1;
        Setdo Source_crt,1;
        MoveL Target_20,v10,fine,tWeldGun\WObj:=Workobject_1;
        MoveL Target_30,v10,fine,tWeldGun\WObj:=Workobject_1;
        MoveL Target_40,v10,fine,tWeldGun\WObj:=Workobject_1;
        WaitTime 1;
        SetDO Trace_on,0;
        SetDO Trace_off,1;
        Setdo Source_crt,0;
        Setdo Show_arc,0;
        Setdo Hide_arc,1;
        MoveL Mid_Right,v1000,fine,tWeldGun\WObj:=Workobject_1;
        MoveL Home,v1000,fine,tWeldGun\WObj:=Workobject_1;
    ENDPROC
    PROC Path_20()
        MoveL Home,v1000,fine,tWeldGun\WObj:=Workobject_1;
        MoveL Mid_Right,v1000,fine,tWeldGun\WObj:=Workobject_1;
        MoveL Target_10,v1000,fine,tWeldGun\WObj:=Workobject_1;
        MoveL Target_20,v1000,fine,tWeldGun\WObj:=Workobject_1;
        MoveL Target_30,v1000,fine,tWeldGun\WObj:=Workobject_1;
        MoveL Target_40,v1000,fine,tWeldGun\WObj:=Workobject_1;
        MoveL Target_50,v1000,fine,tWeldGun\WObj:=Workobject_1;
        MoveL Mid_Right,v1000,fine,tWeldGun\WObj:=Workobject_1;
        MoveL Home,v1000,fine,tWeldGun\WObj:=Workobject_1;
    ENDPROC
ENDMODULE