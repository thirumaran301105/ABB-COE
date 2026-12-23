MODULE PositionerCycle
    ! Welds the first side, tilts and turns the positioner (external axes A and B), then welds the other side.
    ! Axis A = tilt (degrees), axis B = platter turn (degrees). 9E+09 means "leave this axis where it is".
    VAR speeddata vPos:=[100,100,100,45];
    CONST jointtarget Pos_Level:=[[0,0,0,0,0,0],[0,0,9E+09,9E+09,9E+09,9E+09]];
    CONST jointtarget Pos_Tilt:=[[0,0,0,0,0,0],[35,0,9E+09,9E+09,9E+09,9E+09]];
    CONST jointtarget Pos_Tilt_Turned:=[[0,0,0,0,0,0],[35,180,9E+09,9E+09,9E+09,9E+09]];
    CONST jointtarget Pos_Level_Turned:=[[0,0,0,0,0,0],[0,180,9E+09,9E+09,9E+09,9E+09]];

    PROC WeldBothSides()
        Path_10;
        MoveExtJ Pos_Tilt,vPos,fine,tWeldGun;
        MoveExtJ Pos_Tilt_Turned,vPos,fine,tWeldGun;
        MoveExtJ Pos_Level_Turned,vPos,fine,tWeldGun;
        Path_10;
        MoveExtJ Pos_Level,vPos,fine,tWeldGun;
    ENDPROC
ENDMODULE
